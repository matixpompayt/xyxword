'use strict';
(() => {
// ================== KONFIGURACJA ==================
const SAVE = 'xyxword_save_v1';
const HOUR_MS = 3600000;         // czas rzeczywisty: 1 godzina gry = 1 godzina
const SEASON_H = 24 * 30;        // sezon = 30 dni gry
const OFFLINE_MAX_H = 24;   // gracz poza grą: po 24 h gry bez logowania fabryki stają (bez produkcji i ich utrzymania); pojazdy, trasy i reszta świata działają dalej
const CATCH_MAX_H = 14 * 24; // nadrabianie nieobecności: najwyżej 14 dób gry (dalej firma czeka w miejscu)
const asleep = s => s.act != null && s.clock - s.act > OFFLINE_MAX_H * 36e5;
// ===== CZAS GRY: tempo ustawia admin (cfg/time w Firestore) =====
// m: 'local' — zegar gry = zegar rzeczywisty; 'fast' — od chwili r0 (ms rzeczywiste) czas gry płynie k razy szybciej od g0 (k = 0 → pauza)
// j: skoki czasu (np. powrót do czasu lokalnego): { ep, at: kiedy (ms rzecz.), from: czas gry przed, to: czas gry po }
const TC0 = { m: 'local', k: 1, g0: 0, r0: 0, ep: 0, j: [] };
let TCFG = TC0;
try { const c = JSON.parse(localStorage.getItem('xyx_tcfg') || 'null'); if (c && c.m) TCFG = { ...TC0, ...c }; } catch (e) {}
const gNow = () => TCFG.m === 'local' ? Date.now() : TCFG.g0 + (Date.now() - TCFG.r0) * TCFG.k;
const kTxt = k => String(Math.round(k * 100) / 100).replace('.', ',');
const tcTxt = c => c.m === 'local' ? 'czas lokalny 1:1' : c.k === 0 ? 'pauza' : `1:${kTxt(c.k)}`;
function shiftTime(s, d) { // przesuwa wszystkie chwile gry o d ms (skok czasu, pominięcie długiej nieobecności)
  if (!d) return;
  for (const k of ['clock', 'hT', 'rtTry', 'act']) if (s[k]) s[k] += d;
  for (const u of [...(s.veh || []), ...(s.ships || [])]) for (const k of ['t0', 'tD', 'tA', 't1', 'wt']) if (u[k]) u[k] += d;
  for (const c of s.ct || []) if (c.t0) c.t0 += d;
}
function timeSync(s) { // skoki czasu ogłoszone przez admina, których ten zapis jeszcze nie przeszedł
  if (!s || !s.clock) return;
  for (const j of TCFG.j || []) if (j.ep > (s.tep || 0) && (s.last || 0) < j.at) {
    if (s.clock < j.from) advance(s, j.from);   // świat dograny do chwili skoku
    shiftTime(s, j.to - j.from);
  }
  s.tep = Math.max(s.tep || 0, TCFG.ep || 0);
}
const VERSION = window.XYX_VERSION || 'dev';
const REPO = 'matixpompayt/xyxword';
const BRANCH_COST = 2500000, PORT_COST = 15000000, SHIP_COST = 25000000, SHIP_CAP = 40000; // statek: 40 tys. t (masowiec Handysize)
// koszty stałe na godzinę (v0.31: wcześniej 10–13× za wysokie — sam magazyn średni poz. 4 zjadał ~1900 $/h)
const GAR_UPK = 20, PORT_UPK = 800, PLOT_UPK = .00001, MAG_UPK = .00001; // garaż: $ na poziom raz na dobę

const CONT = [
  { id: 'eu', n: 'Europa',      r: { zboze: 1.2, drewno: 1.1, wegiel: 1.2, ruda: .8,  ropa: .4,  krzem: .7,  miedz: .6 } },
  { id: 'na', n: 'Ameryka Pn.', r: { zboze: 1.3, drewno: 1.3, wegiel: 1,   ruda: 1,   ropa: 1.1, krzem: 1,   miedz: .9 } },
  { id: 'sa', n: 'Ameryka Pd.', r: { zboze: 1.1, drewno: 1.5, wegiel: .6,  ruda: 1.3, ropa: 1.2, krzem: .6,  miedz: 1.6 } },
  { id: 'af', n: 'Afryka',      r: { zboze: .7,  drewno: 1,   wegiel: .8,  ruda: 1.2, ropa: 1.5, krzem: .9,  miedz: 1.4 } },
  { id: 'as', n: 'Azja',        r: { zboze: 1,   drewno: .8,  wegiel: 1.5, ruda: 1.1, ropa: 1.4, krzem: 1.6, miedz: 1 } },
  { id: 'au', n: 'Australia',   r: { zboze: .9,  drewno: .7,  wegiel: 1.3, ruda: 1.7, ropa: .6,  krzem: 1.1, miedz: 1.2 } },
];
const CN = Object.fromEntries(CONT.map(c => [c.id, c]));

// Miejscowości: t: 'm' miasto / 'w' wieś, la/lo: współrzędne, port: wybrzeże, ld: ląd (ciężarówki jeżdżą tylko po tym samym lądzie)
const LOCS_BASE = [
  ['hamburg', 'eu', 'Hamburg', 'm', 53.55, 9.99, 1], ['berlin', 'eu', 'Berlin', 'm', 52.52, 13.40], ['warszawa', 'eu', 'Warszawa', 'm', 52.23, 21.01],
  ['szczecin', 'eu', 'Szczecin', 'm', 53.43, 14.55, 1], ['debno', 'eu', 'Dębno', 'w', 52.74, 14.70], ['oberstdorf', 'eu', 'Oberstdorf', 'w', 47.41, 10.28],
  ['londyn', 'eu', 'Londyn', 'm', 51.51, -0.13, 1, 'gb'], ['paryz', 'eu', 'Paryż', 'm', 48.86, 2.35], ['rotterdam', 'eu', 'Rotterdam', 'm', 51.92, 4.48, 1],
  ['madryt', 'eu', 'Madryt', 'm', 40.42, -3.70], ['barcelona', 'eu', 'Barcelona', 'm', 41.39, 2.17, 1], ['marsylia', 'eu', 'Marsylia', 'm', 43.30, 5.37, 1],
  ['mediolan', 'eu', 'Mediolan', 'm', 45.46, 9.19], ['rzym', 'eu', 'Rzym', 'm', 41.90, 12.50], ['wieden', 'eu', 'Wiedeń', 'm', 48.21, 16.37],
  ['praga', 'eu', 'Praga', 'm', 50.08, 14.44], ['gdansk', 'eu', 'Gdańsk', 'm', 54.35, 18.65, 1], ['sztokholm', 'eu', 'Sztokholm', 'm', 59.33, 18.07, 1],
  ['oslo', 'eu', 'Oslo', 'm', 59.91, 10.75, 1], ['kijow', 'eu', 'Kijów', 'm', 50.45, 30.52],
  ['kiruna', 'eu', 'Kiruna', 'w', 67.86, 20.23], ['mragowo', 'eu', 'Mrągowo', 'w', 53.86, 21.30], ['montalcino', 'eu', 'Montalcino', 'w', 43.06, 11.49],
  ['ronda', 'eu', 'Ronda', 'w', 36.74, -5.17], ['bogatynia', 'eu', 'Bogatynia', 'w', 50.91, 14.96],
  ['nowyjork', 'na', 'Nowy Jork', 'm', 40.71, -74.0, 1], ['chicago', 'na', 'Chicago', 'm', 41.88, -87.63], ['houston', 'na', 'Houston', 'm', 29.76, -95.37, 1],
  ['losangeles', 'na', 'Los Angeles', 'm', 34.05, -118.24, 1], ['fargo', 'na', 'Fargo', 'w', 46.88, -96.79], ['elko', 'na', 'Elko', 'w', 40.83, -115.76],
  ['rio', 'sa', 'Rio de Janeiro', 'm', -22.91, -43.17, 1], ['saopaulo', 'sa', 'São Paulo', 'm', -23.55, -46.63], ['buenosaires', 'sa', 'Buenos Aires', 'm', -34.60, -58.38, 1],
  ['santiago', 'sa', 'Santiago', 'm', -33.45, -70.67], ['pergamino', 'sa', 'Pergamino', 'w', -33.89, -60.57], ['calama', 'sa', 'Calama', 'w', -22.45, -68.93],
  ['lagos', 'af', 'Lagos', 'm', 6.52, 3.38, 1], ['kair', 'af', 'Kair', 'm', 30.04, 31.24, 1], ['johannesburg', 'af', 'Johannesburg', 'm', -26.20, 28.05],
  ['durban', 'af', 'Durban', 'm', -29.86, 31.02, 1], ['solwezi', 'af', 'Solwezi', 'w', -12.17, 26.39], ['oloibiri', 'af', 'Oloibiri', 'w', 4.67, 6.32],
  ['szanghaj', 'as', 'Szanghaj', 'm', 31.23, 121.47, 1], ['tokio', 'as', 'Tokio', 'm', 35.68, 139.69, 1, 'jp'], ['shenzhen', 'as', 'Shenzhen', 'm', 22.54, 114.06, 1],
  ['mumbaj', 'as', 'Mumbaj', 'm', 19.08, 72.88, 1], ['seul', 'as', 'Seul', 'm', 37.57, 126.98], ['ordos', 'as', 'Ordos', 'w', 39.60, 109.78],
  ['sydney', 'au', 'Sydney', 'm', -33.87, 151.21, 1], ['melbourne', 'au', 'Melbourne', 'm', -37.81, 144.96, 1], ['perth', 'au', 'Perth', 'm', -31.95, 115.86, 1],
  ['brisbane', 'au', 'Brisbane', 'm', -27.47, 153.03, 1], ['kalgoorlie', 'au', 'Kalgoorlie', 'w', -30.75, 121.47], ['dubbo', 'au', 'Dubbo', 'w', -32.25, 148.60],
];
// pełna lista miejscowości generowana przez tools/build-maps.mjs (www/places.js); LOCS_BASE = polecane miejsca startowe
const LOCS = [];
if (window.XYX_PLACES) for (const [c, d] of Object.entries(window.XYX_PLACES)) { // format kolumnowy z places.js
  const id = d.id.split('|'), n = d.n.split('|');
  const R = window.XYX_REG || { cc: [], rg: [] };
  for (let i = 0; i < id.length; i++) LOCS.push({ id: id[i], c, n: n[i], t: d.t[i], la: d.la[i] / 1000, lo: d.lo[i] / 1000, port: d.p[i] === '1',
    ld: d.ldt[d.ld[i]], pop: d.pop[i], f: d.f[i] === '1', cc: d.cc ? R.cc[d.cc[i]] || '' : '', rg: d.rg ? d.rg[i] : -1 });
} else for (const [id, c, n, t, la, lo, port, ld] of LOCS_BASE) LOCS.push({ id, c, n, t, la, lo, port: !!port, ld: ld || c, pop: 0, f: true });
const LOC = {};
for (const l of LOCS) LOC[l.id] = l;
// ===== PAŃSTWA I REGIONY =====
const REG = (window.XYX_REG && window.XYX_REG.rg) || [];
let DN = null; try { DN = new Intl.DisplayNames(['pl'], { type: 'region' }); } catch (e) {}
const cName = cc => { if (!cc) return 'Brak państwa'; try { return (DN && DN.of(cc)) || cc; } catch (e) { return cc; } };
const flag = cc => cc && /^[A-Z]{2}$/.test(cc) ? String.fromCodePoint(...[...cc].map(ch => 0x1F1A5 + ch.charCodeAt(0))) : '🏳';
const rName = l => l && l.rg >= 0 && REG[l.rg] ? REG[l.rg][0] : '';
const EU = new Set('AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE'.split(' '));
const HI = new Set('AT BE CH CZ DE DK EE ES FI FR GB IE IS IT LU NL NO PT SE SI SK PL HR LT LV GR MT CY HU US CA AU NZ JP KR SG IL AE SA QA KW BH OM UY CL PA TW HK'.split(' '));
const MID = new Set('RU TR BR AR MX CN MY TH ZA KZ RO BG RS BY BA ME MK AL GE AM AZ MD UA CO PE EC VE DO CR CU JM BW NA GA LY DZ IR IQ JO LB TN MA EG ID PH VN IN MN TM UZ'.split(' '));
const TIERS = [ // zamożność państwa: licencja, podatek od sprzedaży, mnożnik ceny działek
  { n: 'bogate', lic: 1200000, tax: .15, land: 1.3 }, { n: 'średnio zamożne', lic: 600000, tax: .10, land: 1 }, { n: 'biedne', lic: 270000, tax: .06, land: .7 }]; // licencje v0.43: ÷3
const tierOf = cc => HI.has(cc) ? 0 : MID.has(cc) ? 1 : 2;
const DUTY = .06; // cło od wartości towaru przy przekraczaniu granicy (poza UE)
const RAW = ['zboze', 'drewno', 'wegiel', 'ruda', 'ropa', 'krzem', 'miedz'];
const RAW2 = ['ziemniaki', 'buraki', 'rzepak', 'owoce', 'winogrona', 'chmiel', 'bawelna', 'kakao', 'kauczuk', 'gaz', 'boksyt', 'kamien', 'zloto'];
const hashS = t => { let h = 2166136261; for (const ch of t) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
const CR_FIX = {
  PL: { wegiel: 1.5, zboze: 1.3, miedz: 1.3 }, DE: { wegiel: 1.2, zboze: 1.1, drewno: 1.1 }, FR: { zboze: 1.5, drewno: 1.1 }, UA: { zboze: 1.6, ruda: 1.3 },
  RU: { ropa: 1.6, drewno: 1.5, ruda: 1.3 }, NO: { ropa: 1.6, drewno: 1.2 }, SE: { ruda: 1.6, drewno: 1.5 }, FI: { drewno: 1.6 }, GB: { ropa: 1.2, wegiel: 1.1 },
  ES: { zboze: 1.1, miedz: 1.2 }, TR: { ruda: 1.2, zboze: 1.1 }, US: { ropa: 1.3, zboze: 1.5, wegiel: 1.3, krzem: 1.3 }, CA: { drewno: 1.7, ropa: 1.4, ruda: 1.3 },
  MX: { ropa: 1.3, miedz: 1.2 }, BR: { drewno: 1.6, ruda: 1.6, zboze: 1.3 }, AR: { zboze: 1.6 }, CL: { miedz: 2 }, PE: { miedz: 1.6 }, VE: { ropa: 1.7 },
  NG: { ropa: 1.7 }, ZA: { wegiel: 1.4, ruda: 1.4 }, CD: { miedz: 1.8 }, ZM: { miedz: 1.8 }, EG: { ropa: 1.2 }, DZ: { ropa: 1.5 }, LY: { ropa: 1.6 },
  CN: { wegiel: 1.7, krzem: 1.6, ruda: 1.2 }, IN: { wegiel: 1.3, zboze: 1.3 }, JP: { krzem: 1.4 }, KR: { krzem: 1.5 }, KZ: { ropa: 1.4, ruda: 1.3 },
  AU: { ruda: 1.9, wegiel: 1.5, miedz: 1.2 } };
// bonusy nowych surowców — dopisywane do państw
const CR_ADD = {
  PL: { ziemniaki: 1.4, buraki: 1.3, rzepak: 1.3, owoce: 1.3, chmiel: 1.2 }, DE: { buraki: 1.3, rzepak: 1.3, chmiel: 1.5, ziemniaki: 1.3 }, CZ: { chmiel: 1.6 },
  FR: { winogrona: 1.7, buraki: 1.3, rzepak: 1.2 }, IT: { winogrona: 1.6, owoce: 1.3 }, ES: { winogrona: 1.4, owoce: 1.5 }, PT: { winogrona: 1.4 }, GR: { owoce: 1.3 },
  UA: { buraki: 1.4, rzepak: 1.3 }, BY: { ziemniaki: 1.5 }, RU: { gaz: 1.8, zloto: 1.4 }, NO: { gaz: 1.6 }, NL: { gaz: 1.3 }, TR: { owoce: 1.4, bawelna: 1.3 },
  US: { bawelna: 1.4, gaz: 1.5, zloto: 1.2 }, CA: { rzepak: 1.6 }, BR: { kakao: 1.3, kauczuk: 1.3, owoce: 1.3 }, CL: { winogrona: 1.3 }, AR: { winogrona: 1.3 },
  CI: { kakao: 2 }, GH: { kakao: 1.8, zloto: 1.5 }, CM: { kakao: 1.5 }, NG: { kakao: 1.4, gaz: 1.4 }, ZA: { zloto: 1.8, winogrona: 1.2 }, GN: { boksyt: 2 },
  EG: { bawelna: 1.5 }, UZ: { bawelna: 1.8 }, TM: { bawelna: 1.5, gaz: 1.6 }, IN: { bawelna: 1.5 }, CN: { bawelna: 1.3, boksyt: 1.4, zloto: 1.3 },
  TH: { kauczuk: 1.9 }, MY: { kauczuk: 1.7 }, VN: { kauczuk: 1.5 }, LR: { kauczuk: 1.6 }, AU: { boksyt: 1.9, zloto: 1.6 }, PE: { zloto: 1.5 }, DZ: { gaz: 1.6 }, KZ: { gaz: 1.3 } };
const CRC = {};
function cRes(cc) { // bonusy surowców państwa (stałe lub wyliczone z kodu państwa)
  if (CRC[cc]) return CRC[cc];
  const h = hashS(cc || 'XX'); let r = {};
  if (CR_FIX[cc]) r = { ...CR_FIX[cc] };
  else { const a = RAW[h % 7], b = RAW[(h >>> 3) % 7], c = RAW[(h >>> 7) % 7];
    r[a] = 1.2 + ((h >>> 11) % 4) / 10; if (b !== a) r[b] = 1.2 + ((h >>> 14) % 3) / 10; if (c !== a && c !== b) r[c] = .7; }
  if (CR_ADD[cc]) Object.assign(r, CR_ADD[cc]); else r[RAW2[(h >>> 17) % RAW2.length]] = 1.3;
  return CRC[cc] = r;
}
const RG_FIX = { 'śląskie': { wegiel: 1.6 }, 'dolnośląskie': { miedz: 1.6 }, 'wielkopolskie': { zboze: 1.4 }, 'lubelskie': { zboze: 1.4 }, 'podlaskie': { zboze: 1.3 },
  'zachodniopomorskie': { drewno: 1.4 }, 'warmińsko-mazurskie': { drewno: 1.4 }, 'lubuskie': { drewno: 1.5 }, 'pomorskie': { krzem: 1.3 }, 'podkarpackie': { ropa: 1.3 },
  'małopolskie': { ruda: 1.2 }, 'opolskie': { zboze: 1.2 }, 'kujawsko-pomorskie': { zboze: 1.3 }, 'łódzkie': { wegiel: 1.4 }, 'mazowieckie': { zboze: 1.2 }, 'świętokrzyskie': { ruda: 1.3 } };
const RRC = {};
function rRes(rg) { // bonus regionu (województwa / landu / stanu)
  if (rg == null || rg < 0 || !REG[rg]) return {};
  if (RRC[rg]) return RRC[rg];
  const [n, cc] = REG[rg];
  if (cc === 'PL' && RG_FIX[n]) return RRC[rg] = RG_FIX[n];
  const h = hashS(n + cc); return RRC[rg] = { [RAW[h % 7]]: 1.15 + ((h >>> 5) % 3) / 10 };
}
const bonList = r => Object.entries(r).sort((a, b) => b[1] - a[1]).map(([g, v]) => `${G[g].n} ×${String(+v.toFixed(2)).replace('.', ',')}`).join(' · ') || 'brak';
const CTRY_N = {};
// ===== WALUTY =====
const CUR_OF = { AD: 'EUR', AT: 'EUR', AX: 'EUR', BE: 'EUR', CY: 'EUR', DE: 'EUR', EE: 'EUR', ES: 'EUR', FI: 'EUR', FR: 'EUR', GF: 'EUR', GR: 'EUR', HR: 'EUR', IE: 'EUR',
  IT: 'EUR', LT: 'EUR', LU: 'EUR', LV: 'EUR', MC: 'EUR', ME: 'EUR', MT: 'EUR', NL: 'EUR', PT: 'EUR', SI: 'EUR', SK: 'EUR', SM: 'EUR', VA: 'EUR', XK: 'EUR', YT: 'EUR',
  PL: 'PLN', CZ: 'CZK', HU: 'HUF', RO: 'RON', BG: 'BGN', SE: 'SEK', DK: 'DKK', FO: 'DKK', NO: 'NOK', CH: 'CHF', LI: 'CHF', GB: 'GBP', IM: 'GBP', JE: 'GBP', GG: 'GBP',
  GI: 'GBP', FK: 'GBP', SH: 'GBP', UA: 'UAH', BY: 'BYN', RU: 'RUB', TR: 'TRY', RS: 'RSD', BA: 'BAM', MK: 'MKD', AL: 'ALL', MD: 'MDL', KZ: 'KZT',
  US: 'USD', CA: 'CAD', MX: 'MXN', BS: 'BSD', BR: 'BRL', AR: 'ARS', CL: 'CLP', CO: 'COP', PE: 'PEN', EC: 'USD', UY: 'UYU', PY: 'PYG', BO: 'BOB', VE: 'VES', GY: 'GYD', SR: 'SRD',
  CN: 'CNY', JP: 'JPY', KR: 'KRW', KP: 'KPW', TW: 'TWD', HK: 'HKD', MO: 'MOP', IN: 'INR', PK: 'PKR', BD: 'BDT', NP: 'NPR', BT: 'BTN', LK: 'LKR', MM: 'MMK', TH: 'THB',
  LA: 'LAK', KH: 'KHR', VN: 'VND', MY: 'MYR', PH: 'PHP', MN: 'MNT', KG: 'KGS', TJ: 'TJS', TM: 'TMT', UZ: 'UZS', AF: 'AFN',
  ZA: 'ZAR', NA: 'NAD', LS: 'LSL', SZ: 'SZL', BW: 'BWP', ZW: 'USD', ZM: 'ZMW', MW: 'MWK', MZ: 'MZN', AO: 'AOA', CD: 'CDF', CG: 'XAF', GA: 'XAF', CM: 'XAF', CF: 'XAF',
  TD: 'XAF', GQ: 'XAF', NG: 'NGN', GH: 'GHS', BJ: 'XOF', BF: 'XOF', CI: 'XOF', GW: 'XOF', ML: 'XOF', NE: 'XOF', SN: 'XOF', TG: 'XOF', GM: 'GMD', GN: 'GNF', SL: 'SLE',
  LR: 'LRD', MR: 'MRU', MA: 'MAD', EH: 'MAD', DZ: 'DZD', TN: 'TND', LY: 'LYD', EG: 'EGP', SD: 'SDG', SS: 'SSP', ER: 'ERN', ET: 'ETB', DJ: 'DJF', SO: 'SOS', KE: 'KES',
  UG: 'UGX', TZ: 'TZS', RW: 'RWF', BI: 'BIF', MG: 'MGA', KM: 'KMF', ST: 'STN', AU: 'AUD', PG: 'PGK' };
const FX0 = { USD: 1, EUR: .92, PLN: 4, CZK: 23, HUF: 360, RON: 4.6, BGN: 1.8, SEK: 10.5, DKK: 6.9, NOK: 10.8, CHF: .88, GBP: .79, UAH: 41, BYN: 3.3, RUB: 90, TRY: 34,
  RSD: 108, BAM: 1.8, MKD: 57, ALL: 92, MDL: 18, KZT: 480, CAD: 1.37, MXN: 18, BSD: 1, BRL: 5.5, ARS: 950, CLP: 930, COP: 4000, PEN: 3.75, UYU: 40, PYG: 7500,
  BOB: 6.9, VES: 36, GYD: 209, SRD: 32, CNY: 7.2, JPY: 150, KRW: 1350, KPW: 900, TWD: 32, HKD: 7.8, MOP: 8, INR: 83, PKR: 280, BDT: 117, NPR: 133, BTN: 83, LKR: 300,
  MMK: 2100, THB: 35, LAK: 21000, KHR: 4100, VND: 25000, MYR: 4.6, PHP: 56, MNT: 3400, KGS: 87, TJS: 10.9, TMT: 3.5, UZS: 12600, AFN: 70, ZAR: 18.5, NAD: 18.5,
  LSL: 18.5, SZL: 18.5, BWP: 13.6, ZMW: 26, MWK: 1730, MZN: 64, AOA: 900, CDF: 2800, XAF: 600, XOF: 600, NGN: 1500, GHS: 15, GMD: 68, GNF: 8600, SLE: 22, LRD: 190,
  MRU: 40, MAD: 10, DZD: 135, TND: 3.1, LYD: 4.8, EGP: 48, SDG: 600, SSP: 1300, ERN: 15, ETB: 57, DJF: 178, SOS: 570, KES: 130, UGX: 3700, TZS: 2600, RWF: 1300,
  BIF: 2900, MGA: 4500, KMF: 450, STN: 22.5, AUD: 1.52, PGK: 3.9 };
const SYM = { USD: ['$', 1], EUR: ['€', 1], GBP: ['£', 1], JPY: ['¥', 1], CNY: ['¥', 1], PLN: [' zł', 0], CHF: ['CHF ', 1], CZK: [' Kč', 0], UAH: [' ₴', 0], RUB: [' ₽', 0],
  TRY: [' ₺', 0], INR: ['₹', 1], KRW: ['₩', 1], BRL: ['R$ ', 1], AUD: ['A$', 1], CAD: ['C$', 1], MXN: ['MX$', 1] };
const SPREAD = .015; // prowizja kantoru
let CDN = null; try { CDN = new Intl.DisplayNames(['pl'], { type: 'currency' }); } catch (e) {}
const curName = c => { try { return (CDN && CDN.of(c)) || c; } catch (e) { return c; } };
const curOfCC = cc => CUR_OF[cc] || 'USD';
const curOf = lid => curOfCC(LOC[lid] ? LOC[lid].cc : '');
const rate = (c, s = S) => (FX0[c] || 1) * ((s && s.fx && s.fx[c]) || 1);
const wal = (s, c) => (s.w && s.w[c]) || 0;
const canC = (s, c, usd) => wal(s, c) + 1e-6 >= usd * rate(c, s);
const payC = (s, c, usd) => { s.w[c] = wal(s, c) - usd * rate(c, s); };
const earnC = (s, c, usd) => { s.w[c] = wal(s, c) + usd * rate(c, s); };
const totUSD = s => Object.entries(s.w || {}).reduce((a, [c, v]) => a + v / rate(c, s), 0);
const homeCur = (s = S) => curOf(s.hl);
function fmtC(v, c) { const sy = SYM[c] || [' ' + c, 0], t = fmt(Math.abs(v)), sg = v < 0 ? '−' : ''; return sy[1] ? sg + sy[0] + t : sg + t + sy[0]; }
const mC = (usd, c) => fmtC(usd * rate(c), c);          // kwota w USD → w walucie c
const mL = (usd, lid) => mC(usd, curOf(lid));            // → w walucie miejscowości
const mH = usd => mC(usd, homeCur());                     // → w walucie siedziby
const canL = (lid, usd) => canC(S, curOf(lid), usd);
const licCost = cc => Math.round(TIERS[tierOf(cc)].lic * (1 + Math.min(1, (CTRY_N[cc] || 0) / 3000)) / 1000) * 1000;
const CAP = { eu: 'hamburg', na: 'nowyjork', sa: 'rio', af: 'lagos', as: 'szanghaj', au: 'sydney' };
const TYPE = {
  m: { n: 'Miasto', slots: 6, step: 2, maxX: 5, land: 180000, xCost: 1500000, raw: 1, fac: 1.15, sell: 1.05,
       d: 'Drogie działki, dużo małych i mało dużych. Fabryki +15%, sprzedaż +5%.' },
  w: { n: 'Wieś', slots: 4, step: 1, maxX: 2, land: 45000, xCost: 500000, raw: 1.25, fac: 1, sell: .95,
       d: 'Tanie działki, dużo średnich i dużych. Farmy i kopalnie +25%, sprzedaż −5%.' },
};
const VEH = {
  van:   { n: 'Dostawczy',     cap: 1.5, spd: 90, cost: 45000,  fuel: .3, l100: 9,  sf: 1.05 },  // ładowność t, spalanie l/100 km, mnożnik czasu jazdy (ograniczenia prędkości)
  truck: { n: 'Ciężarówka',    cap: 12,  spd: 80, cost: 120000, fuel: .6, l100: 24, sf: 1.2 },
  tir:   { n: 'TIR z naczepą', cap: 25,  spd: 75, cost: 170000, fuel: .9, l100: 31, sf: 1.25 },
  // lawety: wożą tylko pojazdy (sl — miejsca na auta), bez ulepszeń
  law4:  { n: 'Laweta (4 auta)', cap: 8, sl: 4, spd: 80, cost: 140000, fuel: .65, l100: 27, sf: 1.2 },
  law8:  { n: 'Autotransporter (8 aut)', cap: 15, sl: 8, spd: 75, cost: 230000, fuel: .9, l100: 33, sf: 1.25 },
  law12: { n: 'Autotransporter z przyczepą (12 aut)', cap: 22, sl: 12, spd: 70, cost: 320000, fuel: 1.05, l100: 37, sf: 1.3 },
};
const LAW = { auta: 1, traktory: 3 }; // towary tylko na lawetę: ile miejsc zajmuje 1 szt.
const SZT = g => !!G[g] && G[g].u === 'szt.'; // tylko całe sztuki w transporcie i sprzedaży
const qI = (g, q) => SZT(g) ? Math.floor(q + 1e-6) : q;
const qMin = g => SZT(g) ? 1 : 1e-9;
// ulepszenia pojazdów: c — koszt jako część ceny pojazdu, cap — ładowność, fuel — spalanie, tm — czas jazdy
const VUP = [
  { n: 'Seryjny', d: 'fabryczna zabudowa', cap: 1, fuel: 1, tm: 1, c: 0 },
  { n: 'Wzmocnione zawieszenie', d: 'resory i opony na większy nacisk', cap: 1.25, fuel: 1.04, tm: 1, c: .06 },
  { n: 'Większa zabudowa', d: 'dłuższa i wyższa skrzynia', cap: 1.5, fuel: 1.08, tm: 1.02, c: .12 },
  { n: 'Przyczepa', d: 'druga oś ładunkowa za pojazdem', cap: 2, fuel: 1.18, tm: 1.06, c: .2 },
  { n: 'Duża przyczepa', d: 'zestaw drogowy — najwięcej towaru naraz', cap: 2.6, fuel: 1.3, tm: 1.1, c: .35 },
];
const vLv = u => Math.min(VUP.length, Math.max(1, u.lv || 1));
const vUp = u => VUP[vLv(u) - 1];
const vUpCost = u => vLv(u) >= VUP.length || VEH[u.k].sl ? Infinity : Math.round(VEH[u.k].cost * VUP[vLv(u)].c);
const vVal = u => VEH[u.k].cost * (1 + VUP.slice(1, vLv(u)).reduce((a, x) => a + x.c, 0)); // cena pojazdu z ulepszeniami
const vSellP = u => Math.round(vVal(u) * Math.max(.25, .6 - (u.odo || 0) / 1e6)); // odsprzedaż: 60% ceny z ulepszeniami, −10% na każde 100 000 km, min. 25%
const POS = { eu: [52, 24], na: [21, 26], sa: [31, 62], af: [53, 54], as: [77, 30], au: [86, 68] };

// towary: realne jednostki (u), ceny w USD za jednostkę (p, stan ~XI 2026), waga jednostki w tonach (w) — do transportu
const G = {
  zboze: { n: 'Zboże', u: 't', p: 260, w: 1 }, ziemniaki: { n: 'Ziemniaki', u: 't', p: 200, w: 1 }, buraki: { n: 'Buraki cukrowe', u: 't', p: 40, w: 1 },
  rzepak: { n: 'Rzepak', u: 't', p: 520, w: 1 }, owoce: { n: 'Owoce', u: 't', p: 600, w: 1 }, winogrona: { n: 'Winogrona', u: 't', p: 700, w: 1 },
  chmiel: { n: 'Chmiel', u: 't', p: 8000, w: 1 }, bawelna: { n: 'Bawełna', u: 't', p: 1600, w: 1 }, kakao: { n: 'Kakao', u: 't', p: 5400, w: 1 },
  drewno: { n: 'Drewno', u: 'm³', p: 60, w: .7 }, kauczuk: { n: 'Kauczuk', u: 't', p: 1800, w: 1 },
  wegiel: { n: 'Węgiel', u: 't', p: 130, w: 1 }, ruda: { n: 'Ruda żelaza', u: 't', p: 92, w: 1 }, ropa: { n: 'Ropa', u: 'bbl', p: 85, w: .136 },
  gaz: { n: 'Gaz ziemny', u: 'tys. m³', p: 300, w: .75 }, krzem: { n: 'Piasek kwarcowy', u: 't', p: 60, w: 1 }, miedz: { n: 'Miedź', u: 't', p: 12000, w: 1 },
  boksyt: { n: 'Boksyt', u: 't', p: 70, w: 1 }, kamien: { n: 'Kamień', u: 't', p: 15, w: 1 }, zloto: { n: 'Złoto', u: 'kg', p: 120000, w: .001 },
  maka: { n: 'Mąka', u: 't', p: 480, w: 1 }, deski: { n: 'Deski', u: 'm³', p: 260, w: .6 }, sklejka: { n: 'Sklejka', u: 'm³', p: 550, w: .6 },
  stal: { n: 'Stal', u: 't', p: 600, w: 1 }, aluminium: { n: 'Aluminium', u: 't', p: 2650, w: 1 }, kable: { n: 'Kable', u: 't', p: 15000, w: 1 },
  plastik: { n: 'Plastik', u: 't', p: 1100, w: 1 }, paliwo: { n: 'Paliwo', u: 't', p: 900, w: 1 }, nawozy: { n: 'Nawozy', u: 't', p: 420, w: 1 },
  farby: { n: 'Farby', u: 't', p: 2500, w: 1 }, chipy: { n: 'Chipy', u: 'tys. szt.', p: 25000, w: .01 }, celuloza: { n: 'Celuloza', u: 't', p: 600, w: 1 },
  papier: { n: 'Papier', u: 't', p: 900, w: 1 }, przedza: { n: 'Przędza', u: 't', p: 2800, w: 1 }, tkanina: { n: 'Tkanina', u: 't', p: 4500, w: 1 },
  pasza: { n: 'Pasza', u: 't', p: 310, w: 1 }, bydlo: { n: 'Bydło', u: 'szt.', p: 1600, w: .6 }, mleko: { n: 'Mleko', u: 't', p: 450, w: 1 },
  swinie: { n: 'Świnie', u: 'szt.', p: 180, w: .11 }, drob: { n: 'Drób', u: 'szt.', p: 2.75, w: .0025 }, jaja: { n: 'Jaja', u: 'tys. szt.', p: 110, w: .065 },
  mieso: { n: 'Mięso', u: 't', p: 3300, w: 1 }, skory: { n: 'Skóry surowe', u: 'szt.', p: 30, w: .03 }, skora: { n: 'Skóra wyprawiona', u: 'm²', p: 20, w: .0015 },
  cukier: { n: 'Cukier', u: 't', p: 480, w: 1 }, olej: { n: 'Olej', u: 't', p: 1150, w: 1 },
  chleb: { n: 'Chleb', u: 't', p: 1400, w: 1 }, meble: { n: 'Meble', u: 'szt.', p: 400, w: .04 }, komputery: { n: 'Komputery', u: 'szt.', p: 700, w: .01 },
  auta: { n: 'Samochody', u: 'szt.', p: 28000, w: 1.4 }, opony: { n: 'Opony', u: 'szt.', p: 60, w: .01 }, opakowania: { n: 'Opakowania', u: 't', p: 1700, w: 1 },
  zabawki: { n: 'Zabawki', u: 'tys. szt.', p: 8000, w: .3 }, leki: { n: 'Leki', u: 'tys. opak.', p: 10000, w: .05 }, kartony: { n: 'Kartony', u: 't', p: 1300, w: 1 },
  ksiazki: { n: 'Książki', u: 'tys. szt.', p: 5000, w: .5 }, ubrania: { n: 'Ubrania', u: 'tys. szt.', p: 6000, w: .3 }, buty: { n: 'Buty', u: 'tys. par', p: 18000, w: .9 },
  bizuteria: { n: 'Biżuteria', u: 'szt.', p: 1100, w: .0002 }, wedliny: { n: 'Wędliny', u: 't', p: 6500, w: 1 }, filety: { n: 'Mięso drobiowe', u: 't', p: 2800, w: 1 },
  ser: { n: 'Ser', u: 't', p: 5200, w: 1 }, soki: { n: 'Soki', u: 'tys. l', p: 1300, w: 1.05 }, piwo: { n: 'Piwo', u: 'tys. l', p: 800, w: 1.05 },
  wino: { n: 'Wino', u: 'tys. l', p: 3000, w: 1.1 }, wodka: { n: 'Wódka', u: 'tys. l', p: 3500, w: 1.1 }, czekolada: { n: 'Czekolada', u: 't', p: 6500, w: 1 },
  ciastka: { n: 'Ciastka', u: 't', p: 3000, w: 1 }, lody: { n: 'Lody', u: 'tys. l', p: 1500, w: .6 },
  telefony: { n: 'Telefony', u: 'szt.', p: 450, w: .0005 }, telewizory: { n: 'Telewizory', u: 'szt.', p: 300, w: .02 }, agd: { n: 'Sprzęt AGD', u: 'szt.', p: 350, w: .06 },
  rowery: { n: 'Rowery', u: 'szt.', p: 250, w: .02 }, traktory: { n: 'Traktory', u: 'szt.', p: 60000, w: 5 },
};
const OLDP = {zboze: 4, ziemniaki: 3, buraki: 3.5, rzepak: 6, owoce: 6, winogrona: 8, chmiel: 9, bawelna: 7, kakao: 12, drewno: 6, kauczuk: 13, wegiel: 8, ruda: 10, ropa: 14, gaz: 9, krzem: 12, miedz: 16, boksyt: 11, kamien: 5, zloto: 400, maka: 14, deski: 18, sklejka: 22, stal: 60, aluminium: 70, kable: 70, plastik: 40, paliwo: 30, nawozy: 26, farby: 55, chipy: 150, celuloza: 16, papier: 40, przedza: 20, tkanina: 60, pasza: 9, bydlo: 90, mleko: 9, swinie: 45, drob: 16, jaja: 3.5, mieso: 80, skory: 20, skora: 65, cukier: 22, olej: 40, chleb: 38, meble: 95, komputery: 1800, auta: 9000, opony: 100, opakowania: 30, zabawki: 120, leki: 300, kartony: 60, ksiazki: 160, ubrania: 140, buty: 200, bizuteria: 550, wedliny: 170, filety: 45, ser: 70, soki: 28, piwo: 16, wino: 60, wodka: 60, czekolada: 80, ciastka: 60, lody: 50, telefony: 900, telewizory: 700, agd: 560, rowery: 350, traktory: 9000};
const GK = Object.keys(G);

// t: 0 surowce, 1 przetwórstwo, 2 produkty końcowe
// działy przemysłu (jak w Economy World)
const DEP = [
  { id: 'uprawa', n: 'Uprawa roślin', i: '🌾' }, { id: 'wydob', n: 'Przemysł wydobywczy', i: '⛏️' }, { id: 'lesn', n: 'Leśnictwo', i: '🌲' },
  { id: 'drzew', n: 'Przemysł drzewny', i: '🪵' }, { id: 'metal', n: 'Przemysł metalurgiczny', i: '🔩' }, { id: 'plast', n: 'Przemysł plastikowy', i: '🧴' },
  { id: 'chem', n: 'Przemysł chemiczny', i: '⚗️' }, { id: 'papier', n: 'Przemysł celulozowo-papierniczy', i: '📦' }, { id: 'tekst', n: 'Przemysł tekstyliów', i: '🧵' },
  { id: 'odziez', n: 'Przemysł odzieżowy', i: '👕' }, { id: 'pasza', n: 'Przemysł paszowy', i: '🌽' }, { id: 'hodowla', n: 'Hodowla zwierząt', i: '🐄' },
  { id: 'mieso', n: 'Branża mięsna', i: '🥩' }, { id: 'spoz', n: 'Branża spożywcza', i: '🍞' }, { id: 'alko', n: 'Branża alkoholowa', i: '🍺' },
  { id: 'slod', n: 'Branża słodyczy', i: '🍫' }, { id: 'elektr', n: 'Przemysł elektroniczny', i: '💻' }, { id: 'mech', n: 'Przemysł mechaniczny', i: '🚗' },
];
// c: [wydajność na poziomie 1, na poziomie 10] — w jednostkach głównego produktu na godzinę (pierwszy w out);
// in / out: ilości na 1 jednostkę głównego produktu. Maksima z realnych największych zakładów świata (przybliżone).
const B = {
  // Uprawa roślin (plon/ha ÷ 8760 h; max ≈ największe agroholdingi)
  farma:     { n: 'Farma zboża',           d: 'uprawa', t: 0, c: [1, 500],     out: { zboze: 1 } },
  pole_ziem: { n: 'Pole ziemniaków',       d: 'uprawa', t: 0, c: [3, 900],     out: { ziemniaki: 1 } },
  pole_bur:  { n: 'Plantacja buraków',     d: 'uprawa', t: 0, c: [6, 1500],    out: { buraki: 1 } },
  pole_rzep: { n: 'Pole rzepaku',          d: 'uprawa', t: 0, c: [.4, 120],    out: { rzepak: 1 } },
  sad:       { n: 'Sad',                   d: 'uprawa', t: 0, c: [1, 300],     out: { owoce: 1 } },
  winnica:   { n: 'Winnica',               d: 'uprawa', t: 0, c: [.3, 80],     out: { winogrona: 1 } },
  chmielnik: { n: 'Chmielnik',             d: 'uprawa', t: 0, c: [.03, 10],    out: { chmiel: 1 } },
  pl_baw:    { n: 'Plantacja bawełny',     d: 'uprawa', t: 0, c: [.1, 60],     out: { bawelna: 1 } },
  pl_kak:    { n: 'Plantacja kakao',       d: 'uprawa', t: 0, c: [.05, 25],    out: { kakao: 1 } },
  // Wydobycie
  kamien:    { n: 'Kamieniołom',           d: 'wydob', t: 0, c: [50, 1500],    out: { kamien: 1 } },
  kop_weg:   { n: 'Kopalnia węgla',        d: 'wydob', t: 0, c: [300, 8500],   out: { wegiel: 1 } },   // North Antelope Rochelle ~76 Mt/rok
  kop_rud:   { n: 'Kopalnia rudy żelaza',  d: 'wydob', t: 0, c: [1000, 50000], out: { ruda: 1 } },     // Serra Norte ~103 Mt/rok ≈ 11,7 tys. t/h
  szyb:      { n: 'Pole naftowe',          d: 'wydob', t: 0, c: [100, 160000], out: { ropa: 1 } },     // Ghawar 3,8 mln bbl/dzień
  szyb_gaz:  { n: 'Złoże gazu',            d: 'wydob', t: 0, c: [10, 3000],    out: { gaz: 1 } },      // Ghawar ~2,5 mld ft³/dzień
  kop_krz:   { n: 'Kopalnia piasku kwarcowego', d: 'wydob', t: 0, c: [20, 600], out: { krzem: 1 } },
  kop_mie:   { n: 'Kopalnia miedzi',       d: 'wydob', t: 0, c: [2, 150],      out: { miedz: 1 } },    // Escondida ~1,28 mln t/rok
  kop_bok:   { n: 'Kopalnia boksytu',      d: 'wydob', t: 0, c: [100, 4000],   out: { boksyt: 1 } },
  kop_zlo:   { n: 'Kopalnia złota',        d: 'wydob', t: 0, c: [.1, 10],      out: { zloto: 1 } },    // Muruntau ~83 t/rok
  // Leśnictwo
  las:       { n: 'Wyrąb lasu',            d: 'lesn', t: 0, c: [10, 3000],     out: { drewno: 1 } },
  pl_kau:    { n: 'Plantacja kauczuku',    d: 'lesn', t: 0, c: [.1, 50],       out: { kauczuk: 1 } },
  // Drzewny
  tartak:    { n: 'Tartak',                d: 'drzew', t: 1, c: [2, 130],      in: { drewno: 2 }, out: { deski: 1 } },
  sklejka:   { n: 'Wytwórnia sklejki',     d: 'drzew', t: 1, c: [1, 60],       in: { drewno: 2.5 }, out: { sklejka: 1 } },
  meblarnia: { n: 'Fabryka mebli',         d: 'drzew', t: 2, c: [5, 1500],     in: { deski: .3 }, out: { meble: 1 } },
  // Metalurgia
  huta:      { n: 'Huta stali',            d: 'metal', t: 1, c: [20, 2500],    in: { ruda: 1.6, wegiel: .8 }, out: { stal: 1 } },   // ~21 mln t/rok
  huta_al:   { n: 'Huta aluminium',        d: 'metal', t: 1, c: [5, 175],      in: { boksyt: 4.5, wegiel: .6 }, out: { aluminium: 1 } }, // ~1,5 mln t/rok
  kablownia: { n: 'Fabryka kabli',         d: 'metal', t: 1, c: [1, 40],       in: { miedz: .85, plastik: .2 }, out: { kable: 1 } },
  // Plastikowy
  rafineria: { n: 'Zakład petrochemiczny', d: 'plast', t: 1, c: [5, 200],     in: { ropa: 8 }, out: { plastik: 1 } },
  opakow:    { n: 'Fabryka opakowań',      d: 'plast', t: 2, c: [1, 80],       in: { plastik: 1.05 }, out: { opakowania: 1 } },
  zabawki:   { n: 'Fabryka zabawek',       d: 'plast', t: 2, c: [.5, 100],     in: { plastik: .3, farby: .02 }, out: { zabawki: 1 } },
  opony:     { n: 'Fabryka opon',          d: 'plast', t: 2, c: [20, 3000],    in: { kauczuk: .004, stal: .002 }, out: { opony: 1 } },
  // Chemia
  raf_pal:   { n: 'Rafineria paliw',       d: 'chem', t: 1, c: [50, 6700],     in: { ropa: 8.7 }, out: { paliwo: 1 } },  // Jamnagar 1,4 mln bbl/dzień
  nawozy:    { n: 'Zakłady azotowe',       d: 'chem', t: 1, c: [5, 650],       in: { gaz: .55 }, out: { nawozy: 1 } },   // QAFCO 5,6 mln t mocznika/rok
  farby:     { n: 'Fabryka farb',          d: 'chem', t: 1, c: [1, 60],        in: { ropa: 2, kamien: .5 }, out: { farby: 1 } },
  leki:      { n: 'Fabryka leków',         d: 'chem', t: 2, c: [.5, 50],       in: { gaz: .2, opakowania: .03 }, out: { leki: 1 } },
  // Celulozowo-papierniczy
  celuloza:  { n: 'Celulozownia',          d: 'papier', t: 1, c: [5, 300],     in: { drewno: 4.2 }, out: { celuloza: 1 } },  // Suzano Cerrado 2,55 mln t/rok
  papiernia: { n: 'Papiernia',             d: 'papier', t: 1, c: [2, 150],     in: { celuloza: 1.05 }, out: { papier: 1 } },
  kartonow:  { n: 'Kartonownia',           d: 'papier', t: 2, c: [1, 100],     in: { papier: 1.1 }, out: { kartony: 1 } },
  drukarnia: { n: 'Drukarnia',             d: 'papier', t: 2, c: [.2, 20],     in: { papier: .5, farby: .01 }, out: { ksiazki: 1 } },
  // Tekstylia
  przedz:    { n: 'Przędzalnia',           d: 'tekst', t: 1, c: [.2, 15],      in: { bawelna: 1.15 }, out: { przedza: 1 } },
  tkalnia:   { n: 'Tkalnia',               d: 'tekst', t: 1, c: [.2, 12],      in: { przedza: 1.05 }, out: { tkanina: 1 } },
  garbarnia: { n: 'Garbarnia',             d: 'tekst', t: 1, c: [50, 6000],    in: { skory: .25 }, out: { skora: 1 } },
  // Odzież
  szwalnia:  { n: 'Szwalnia',              d: 'odziez', t: 2, c: [.1, 25],     in: { tkanina: .25 }, out: { ubrania: 1 } },
  obuwie:    { n: 'Fabryka obuwia',        d: 'odziez', t: 2, c: [.05, 15],    in: { skora: 150, kauczuk: .3 }, out: { buty: 1 } },
  jubiler:   { n: 'Pracownia jubilerska',  d: 'odziez', t: 2, c: [2, 800],     in: { zloto: .005 }, out: { bizuteria: 1 } },
  // Pasze
  paszarnia: { n: 'Wytwórnia pasz',        d: 'pasza', t: 1, c: [2, 150],      in: { zboze: .6, ziemniaki: .3 }, out: { pasza: 1 } },
  paszarnia2:{ n: 'Mieszalnia pasz rzepakowych', d: 'pasza', t: 1, c: [1, 80], in: { rzepak: .5, nawozy: .02 }, out: { pasza: 1 } },
  // Hodowla
  obora:     { n: 'Ferma bydła mlecznego', d: 'hodowla', t: 1, c: [.5, 60],    in: { pasza: .9 }, out: { mleko: 1, bydlo: .05 } },
  chlewnia:  { n: 'Chlewnia',              d: 'hodowla', t: 1, c: [2, 250],    in: { pasza: .3 }, out: { swinie: 1 } },   // Muyuan ~2,1 mln świń/rok
  brojlery:  { n: 'Ferma brojlerów',       d: 'hodowla', t: 1, c: [100, 10000], in: { pasza: .004 }, out: { drob: 1 } },
  kurnik:    { n: 'Ferma niosek',          d: 'hodowla', t: 1, c: [.2, 120],   in: { pasza: .15 }, out: { jaja: 1, drob: 2 } }, // CP Pinggu ~1 mld jaj/rok
  // Mięsna
  ubojnia:   { n: 'Ubojnia',               d: 'mieso', t: 1, c: [1, 120],      in: { swinie: 9, bydlo: .3 }, out: { mieso: 1, skory: .3 } }, // Tar Heel ~32 tys. świń/dzień
  wedliny:   { n: 'Zakład wędliniarski',   d: 'mieso', t: 2, c: [.5, 40],      in: { mieso: 1.2 }, out: { wedliny: 1 } },
  drobiarnia:{ n: 'Zakład drobiarski',     d: 'mieso', t: 2, c: [.5, 60],      in: { drob: 570 }, out: { filety: 1 } },
  // Spożywcza
  mlyn:      { n: 'Młyn',                  d: 'spoz', t: 1, c: [2, 360],       in: { zboze: 1.33 }, out: { maka: 1 } },     // Bogasari ~11,6 tys. t pszenicy/dzień
  cukrownia: { n: 'Cukrownia',             d: 'spoz', t: 1, c: [2, 130],       in: { buraki: 6.25 }, out: { cukier: 1 } },  // ~18 tys. t buraków/dzień
  tlocznia:  { n: 'Olejarnia',             d: 'spoz', t: 1, c: [.5, 60],       in: { rzepak: 2.4 }, out: { olej: 1, pasza: 1.4 } },
  piekarnia: { n: 'Piekarnia',             d: 'spoz', t: 2, c: [.2, 30],       in: { maka: .7 }, out: { chleb: 1 } },
  mleczarnia:{ n: 'Mleczarnia',            d: 'spoz', t: 2, c: [.1, 25],       in: { mleko: 10 }, out: { ser: 1 } },
  sokownia:  { n: 'Tłocznia soków',        d: 'spoz', t: 2, c: [.5, 100],      in: { owoce: 1.4, opakowania: .03 }, out: { soki: 1 } },
  // Alkohole
  browar:    { n: 'Browar',                d: 'alko', t: 2, c: [1, 300],       in: { zboze: .17, chmiel: .0015 }, out: { piwo: 1 } }, // ~24 mln hl/rok
  winiarnia: { n: 'Winiarnia',             d: 'alko', t: 2, c: [.1, 40],       in: { winogrona: 1.4 }, out: { wino: 1 } },
  gorzelnia: { n: 'Gorzelnia',             d: 'alko', t: 2, c: [.1, 20],       in: { ziemniaki: 2, zboze: .5 }, out: { wodka: 1 } },
  // Słodycze
  czekol:    { n: 'Fabryka czekolady',     d: 'slod', t: 2, c: [.2, 45],       in: { kakao: .4, cukier: .45, mleko: 1 }, out: { czekolada: 1 } }, // Wieze ~1000 t/dzień
  cukiernia: { n: 'Cukiernia',             d: 'slod', t: 2, c: [.2, 25],       in: { maka: .5, cukier: .3, jaja: 2 }, out: { ciastka: 1 } },
  lodziarnia:{ n: 'Wytwórnia lodów',       d: 'slod', t: 2, c: [.5, 60],       in: { mleko: .6, cukier: .15, owoce: .1 }, out: { lody: 1 } },
  // Elektronika
  fab_chip:  { n: 'Fabryka chipów',        d: 'elektr', t: 1, c: [.3, 45],     in: { krzem: .02, miedz: .002, gaz: .5 }, out: { chipy: 1 } }, // GigaFab >100 tys. wafli/mies.
  fab_pc:    { n: 'Fabryka komputerów',    d: 'elektr', t: 2, c: [5, 2000],    in: { chipy: .01, plastik: .005, aluminium: .003 }, out: { komputery: 1 } },
  fab_tel:   { n: 'Fabryka telefonów',     d: 'elektr', t: 2, c: [50, 21000],  in: { chipy: .008, plastik: .0001, aluminium: .0002 }, out: { telefony: 1 } }, // Zhengzhou ~500 tys./dzień
  fab_tv:    { n: 'Fabryka telewizorów',   d: 'elektr', t: 2, c: [10, 3000],   in: { chipy: .004, plastik: .008, kable: .001 }, out: { telewizory: 1 } },
  // Mechaniczny
  fab_agd:   { n: 'Fabryka AGD',           d: 'mech', t: 2, c: [10, 1500],     in: { stal: .04, plastik: .015, kable: .002 }, out: { agd: 1 } },
  fab_row:   { n: 'Fabryka rowerów',       d: 'mech', t: 2, c: [5, 1000],      in: { stal: .008, aluminium: .006, opony: .2 }, out: { rowery: 1 } },
  fab_trak:  { n: 'Fabryka traktorów',     d: 'mech', t: 2, c: [.1, 15],       in: { stal: 4, opony: 4, paliwo: .1 }, out: { traktory: 1 } },
  fab_aut:   { n: 'Fabryka samochodów',    d: 'mech', t: 2, c: [1, 180],       in: { stal: 1, plastik: .2, chipy: .1, opony: 5, paliwo: .045 }, out: { auta: 1 } }, // Hyundai Ulsan ~1,5 mln/rok; paliwo: 60 l benzyny na auto ≈ 45 kg
};
// ===== POZIOMY I KOSZTY =====
const LVMAX = 10, T0 = 72, T0UP = 48;                     // 10 poziomów; budowa zwraca się w ~150 h gry
const vOut = d => Object.entries(d.out).reduce((a, [g, v]) => a + v * G[g].p, 0);
const vIn = d => Object.entries(d.in || {}).reduce((a, [g, v]) => a + v * G[g].p, 0);
const OPEX = id => 0;   // koszt produkcji usunięty (v0.40); wcześniej część marży: 0,5 → 0,38 → 0,25 → 0,15. Zostają: utrzymanie, działki, transport, podatek
const START_H = 24 * 7;                                                      // ulga na start: przez pierwsze 7 dni gry produkcja o połowę tańsza
const PWS = [.25, .5, .75, 1];                                                // moc produkcji zakładu
const CQM = new Map(); // pamięć: wydajność zależy tylko od rodzaju i poziomu
const capQ = (id, l) => { const k = id + ':' + l; let v = CQM.get(k); if (v === undefined) { const [a, b] = B[id].c; v = a * Math.pow(b / a, (Math.min(LVMAX, Math.max(1, l)) - 1) / (LVMAX - 1)); CQM.set(k, v); } return v; };
const mainG = id => Object.keys(B[id].out)[0];
const netH = (id, l) => capQ(id, l) * (vOut(B[id]) - vIn(B[id])) * .5;  // tylko do cen budowy (bez zmian od v0.25)
const r2 = v => { const e = Math.pow(10, Math.max(0, Math.floor(Math.log10(Math.max(1, v))) - 1)); return Math.round(v / e) * e; };
const LVC = {};
function lvCost(id, l) { // koszt wejścia na poziom l (l = 1 to budowa)
  const k = id + l; if (LVC[k]) return LVC[k];
  return LVC[k] = l <= 1 ? r2(Math.max(20000, netH(id, 1) * T0)) : r2((netH(id, l) - netH(id, l - 1)) * T0UP); // v0.43: rozbudowa taniej (bez +12% za poziom, 48 h zamiast 72 h)
}
const cumCost = (id, l) => { let c = 0; for (let i = 1; i <= l; i++) c += lvCost(id, i); return c; };

// gdzie powstaje towar (do przepisów i kategorii)
B.drukarnia.sz = 1; B.kartonow.sz = 1; // lżejsze zakłady papiernicze na średniej działce
const MADE = {}; for (const [id, d] of Object.entries(B)) for (const g in d.out) (MADE[g] = MADE[g] || []).push(id);
const USED = {}; for (const [id, d] of Object.entries(B)) for (const g in d.in || {}) (USED[g] = USED[g] || []).push(id);
const GCC = {};
function gCost(g, dp = 0) { // przybliżony koszt wytworzenia 1 jedn. we własnym łańcuchu (produkcja; surowce kupowane — po cenie świata), $
  if (GCC[g] !== undefined) return GCC[g];
  const ts = MADE[g] || []; if (!ts.length || dp > 5) return G[g].p;
  let best = Infinity;
  for (const t of ts) { const d = B[t], vo = vOut(d); if (!vo) continue;
    const c = (OPEX(t) + Object.entries(d.in || {}).reduce((a, [x, v]) => a + v * gCost(x, dp + 1), 0)) * (d.out[g] * G[g].p / vo) / d.out[g];
    best = Math.min(best, c); }
  return GCC[g] = isFinite(best) ? best : G[g].p;
}
const GDEP = g => MADE[g] ? B[MADE[g][0]].d : 'uprawa';
const ISRAW = g => !!(MADE[g] && MADE[g].some(id => !B[id].in));

const TIER = ['Surowce', 'Przetwórstwo', 'Produkty'];
const AI_NAMES = ['Krupp & Syn', 'Nordic Grain', 'Pacific Motors', 'Sahara Oil', 'Shenzhen Chips', 'Andes Mining', 'Outback Steel', 'Baltic Bakeries'];
const PERKS = {
  prod: { n: 'Wydajność produkcji', d: '+8% produkcji na poziom' },
  upk:  { n: 'Niższe koszty',       d: '−7% kosztów utrzymania na poziom' },
  ship: { n: 'Szybszy transport',   d: '+20% prędkości statków i pojazdów na poziom' },
  sell: { n: 'Negocjacje',          d: '+4% do cen sprzedaży na poziom' },
};
const SEASON_PP = [12, 8, 6, 4, 3, 2, 2, 1, 1];

// ================== NARZĘDZIA ==================
const $ = id => document.getElementById(id);
const rnd = (a, b) => a + Math.random() * (b - a);
const rPick = a => a[Math.floor(Math.random() * a.length)];
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
for (const id in B) B[id].cost = lvCost(id, 1);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function fmt(n) {
  const a = Math.abs(n), s = n < 0 ? '−' : '';
  if (a >= 1e9) return s + (a / 1e9).toFixed(2).replace('.', ',') + ' mld';
  if (a >= 1e6) return s + (a / 1e6).toFixed(2).replace('.', ',') + ' mln';
  if (a >= 1e4) return s + (a / 1e3).toFixed(1).replace('.', ',') + ' tys.';
  if (a >= 100) return s + Math.round(a).toString();
  return s + a.toFixed(a % 1 ? 1 : 0).replace('.', ',');
}
const money = n => (n < 0 ? '−$' : '$') + fmt(Math.abs(n));
const qty = n => { const a = Math.abs(n); return a >= 100 ? Math.floor(n).toLocaleString('pl-PL') : (Math.floor(n * (a >= 10 ? 10 : a >= 1 ? 100 : 1000)) / (a >= 10 ? 10 : a >= 1 ? 100 : 1000)).toString().replace('.', ','); };
const fl = x => Math.floor(x * 1000 + 1e-9) / 1000;
const uq = (v, g) => `${qty(v)} ${G[g].u}`;
function kmLL(la1, lo1, la2, lo2) {
  const r = Math.PI / 180;
  const h = Math.sin((la2 - la1) * r / 2) ** 2 + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin((lo2 - lo1) * r / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}
function km(a, b) { const A = LOC[a], B = LOC[b]; return kmLL(A.la, A.lo, B.la, B.lo); }
const norm = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/ł/g, 'l');
const popTxt = p => p >= 1e6 ? (p / 1e6).toFixed(1).replace('.', ',') + ' mln' : p >= 1000 ? Math.round(p / 1000) + ' tys.' : String(p);
const FOUND = { w: 1000000, m: 6000000 };
const kmTxt = k => Math.round(k).toLocaleString('pl-PL') + ' km';
const SCC = {};
const SC = g => SCC[g] || (SCC[g] = 150 * Math.max(1, ...(MADE[g] || []).map(id => capQ(id, 6) * B[id].out[g]))); // głębokość rynku

// ================== STAN ==================
let S, ui = { tab: 'firma', bc: 'eu', bl: 'hamburg', ml: 'hamburg', buyG: 'zboze', buyQ: 100, sf: {}, vf: {}, z: {}, resetArm: false, update: null, snap: (() => { try { return localStorage.getItem('xyx_snap') !== '0'; } catch (e) { return true; } })() };

const COLORS = ['#e0823f', '#3fcf7f', '#4aa3ff', '#c77dff', '#ff5d8f', '#f5c542'];
const DIFF = [
  { n: 'Łatwy', cash: 8000000, ai: .8, d: '$8 mln na start, wolniejsza konkurencja' },
  { n: 'Normalny', cash: 5000000, ai: 1, d: '$5 mln na start' },
  { n: 'Trudny', cash: 3000000, ai: 1.25, d: '$3 mln na start, agresywna konkurencja' },
];
function mkAI(base, diff = 1) {
  const names = [...AI_NAMES].sort(() => Math.random() - .5).slice(0, 7), k = DIFF[diff].ai;
  return names.map(n => ({ n, w: base * rnd(.35, 1.15), r: rnd(.0022, .0042) * k }));
}
function newLoc() { return { bld: [], yard: {}, auto: {}, x: 0, port: false, gar: 0 }; }
function ensureL(s, lid) { return s.L[lid] || (s.L[lid] = newLoc()); }
function newState(o = {}) {
  const hl = o.hl || CAP[o.hq || 'eu'], hq = LOC[hl].c, diff = o.diff ?? 1, cash = DIFF[diff].cash;
  const m = {};
  for (const g of GK) m[g] = { sat: 0, d: rnd(.9, 1.1), h: [] };
  const s = {
    v: 2, created: Date.now(), setup: !!o.done, ceo: o.ceo || '', name: o.name || 'Moja Firma', color: o.color || COLORS[0], hq, hl, diff,
    w: { [curOfCC(LOC[hl].cc)]: cash * (FX0[curOfCC(LOC[hl].cc)] || 1) }, fx: {}, fxp: {}, hour: 0, last: Date.now(), tep: TCFG.ep,
    c: { [hq]: {} }, lic: { [LOC[hl].cc]: true }, L: { [hl]: newLoc() }, ships: [], veh: [], custom: [], nid: 1, m, ai: mkAI(cash, diff),
    pl: 1, ec: 2, tr: 1, rt: 2, ec3: 1, ec4: 1, cr: 60, loans: [], clock: gNow(), pkG: gNow() + 2 * DAY, fm: {}, ct: [], pend: [], season: 1, pp: 0, perk: { prod: 0, upk: 0, ship: 0, sell: 0 }, ev: [],
    news: [], inc: 0, upk: 0, lastSeason: null, tut: { step: o.tut === false ? 99 : 0, sold: false, rew: false },
  };
  for (const g of GK) m[g].h = Array(8).fill(price(g, s));
  addNews(s, `Start! ${s.ceo ? 'Prezes ' + s.ceo + ', masz' : 'Masz'} ${fmtC(cash * (FX0[curOfCC(LOC[hl].cc)] || 1), curOfCC(LOC[hl].cc))} i siedzibę: ${LOC[hl].n} (${CN[hq].n}).`);
  return s;
}
// zapis z 0.1–0.3 (kontynenty bez miejscowości) → wszystko trafia do stolicy kontynentu
function migrate(s) {
  if (s.setup === undefined) s.setup = true;
  s.hq = s.hq || 'eu'; s.color = s.color || COLORS[0]; s.diff = s.diff ?? 1; s.ceo = s.ceo || '';
  s.tut = s.tut || { step: 99, sold: true, rew: true };
  s.L = {}; s.veh = []; s.custom = [];
  const nc = {};
  for (const cid in s.c) {
    const br = s.c[cid], lid = CAP[cid], L = newLoc();
    L.bld = br.bld || []; L.inv = br.inv || {}; L.auto = br.auto || {}; L.port = !!br.port;
    L.x = Math.max(0, Math.ceil((L.bld.length - TYPE.m.slots) / TYPE.m.step));
    s.L[lid] = L; nc[cid] = {};
  }
  s.c = nc;
  for (const sh of s.ships) for (const k of ['at', 'from', 'to']) if (sh[k] && CAP[sh[k]]) sh[k] = CAP[sh[k]];
  s.hl = CAP[s.hq]; s.v = 2;
  if (s.tut.step < 99 && s.tut.step > 0) s.tut.step = 99;
  addNews(s, 'Aktualizacja: miasta i wsie! Twoje zakłady przeniesiono do stolic kontynentów.');
  return s;
}
let SAVE_KEY = SAVE; // gość: SAVE; konto: SAVE + '_' + uid
function parseSave(raw) {
  try {
    const s = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (s && s.v === 2) {
      s.custom = s.custom || [];
      for (const g of GK) if (!s.m[g]) s.m[g] = { sat: 0, d: rnd(.9, 1.1), h: Array(8).fill(G[g].p) };
      if (!s.w) { // zapis sprzed walut: cała gotówka do waluty siedziby
        const hc = curOfCC((LOC[s.hl] || {}).cc); s.w = { [hc]: (s.cash || 0) * (FX0[hc] || 1) }; s.fx = {}; s.fxp = {}; delete s.cash;
        s.news = s.news || []; s.news.unshift({ h: s.hour || 0, t: `Aktualizacja: waluty! Gotówka przeliczona na ${curName(hc)}. Kantor jest w zakładce Rynek.` });
      }
      if (!s.pl) migPlots(s);
      if (s.rt === 1) { s.rt = 2; for (const u of [...s.veh, ...s.ships]) if (u.r && !u.r.pk) delete u.r; }
      if (!s.tr) { s.tr = 1; s.lm = {}; for (const L of Object.values(s.L)) L.auto = {}; s.news = s.news || []; s.news.unshift({ h: s.hour || 0, t: 'Aktualizacja: magazyny i handel! Zakłady trzymają ~4 h produkcji — postaw magazyn. Sprzedajesz pojazdami w dowolnej miejscowości, każda ma swoją cenę. Auto-sprzedaż zastąpiły trasy.' }); }
      if (s.ec !== 2) { // zapis sprzed realnych jednostek: pieniądze ×100, towary przeliczone wartością
        for (const c in s.w) s.w[c] *= 100;
        const cv = (g, q) => q * (OLDP[g] || G[g].p) * 100 / G[g].p;
        for (const lid in s.L) { const L = s.L[lid]; for (const g in L.inv) { if (!G[g]) { delete L.inv[g]; continue; } L.inv[g] = cv(g, L.inv[g]); }
          for (const b of L.bld) b.l = clamp(b.l, 1, LVMAX); }
        for (const v of [...s.veh, ...s.ships]) if (v.q && v.g && G[v.g]) v.q = cv(v.g, v.q);
        for (const a of s.ai || []) a.w *= 100;
        s.inc = (s.inc || 0) * 100; s.upk = (s.upk || 0) * 100;
        for (const g of GK) s.m[g] = { sat: 0, d: rnd(.9, 1.1), h: Array(8).fill(G[g].p) };
        s.ec = 2; s.news = s.news || [];
        s.news.unshift({ h: s.hour || 0, t: 'Aktualizacja: realna ekonomia! Towary w tonach, litrach i sztukach, realne ceny, zakłady z 10 poziomami wydajności. Gotówka ×100.' });
      }
      if (!s.rt) { // czas rzeczywisty, składy zakładów, firmy
        s.rt = 1; s.clock = s.last || Date.now(); s.hT = s.clock + 36e5; s.fm = {}; s.ct = []; s.pend = []; delete s.lm;
        for (const L of Object.values(s.L)) {
          const inv = L.inv || {}; delete L.inv; L.yard = L.yard || {};
          for (const g in inv) {
            if (!G[g] || inv[g] <= 1e-6) continue;
            const pb = L.bld.find(b => B[b.t] && B[b.t].out[g]) || L.bld.find(b => B[b.t] && (B[b.t].in || {})[g]);
            const put = putL(L, g, inv[g], pb ? 'b' + pb.id : undefined); if (inv[g] - put > 1e-9) L.yard[g] = (L.yard[g] || 0) + inv[g] - put;
          }
        }
        for (const u of [...s.veh, ...s.ships]) { if (u.st !== 'idle') { u.at = u.to || u.at; u.st = 'idle'; u.to = null; } delete u.r; u.pos = null; u.job = null; }
        s.news = s.news || []; s.news.unshift({ h: s.hour || 0, c: s.clock, t: 'Aktualizacja: czas rzeczywisty (1 h = 1 h)! Każdy zakład ma swój skład, w miastach są firmy-odbiorcy, pojazdy jeżdżą po prawdziwych drogach, są kontrakty. Stary towar leży na placu. Trasy trzeba ustawić od nowa.' });
      }
      if (!s.lic) { // zapis sprzed państw: licencje tam, gdzie gracz już działa, + stolice opłaconych kontynentów
        s.lic = {};
        const add = id => { const l = LOC[id]; if (l && l.cc) s.lic[l.cc] = true; };
        add(s.hl); for (const id in s.L) add(id); for (const cid in s.c) add(CAP[cid]);
        s.news = s.news || []; s.news.unshift({ h: s.hour || 0, t: 'Aktualizacja: państwa i regiony! Każde państwo ma licencję, podatki i własne bonusy surowców.' });
      }
      if (!s.ec4) { s.ec4 = 1; for (const lid in s.L || {}) if (s.L[lid]) s.L[lid].pc = 0; } // v0.40: koszt produkcji usunięty — naliczone, niezapłacone kasujemy
      if (!s.ec3) { // v0.31: trasy do firm same szukają najlepszego odbiorcy; niższe koszty stałe
        s.ec3 = 1;
        for (const u of [...(s.veh || []), ...(s.ships || [])]) if (u.r && u.r.dr && u.r.dr.k === 'f' && !String(u.r.dr.id || '').startsWith('o:')) u.r.auto = true;
        s.news = s.news || []; s.news.unshift({ h: s.hour || 0, c: s.clock, t: 'Aktualizacja: niższe koszty magazynów, działek, garaży i pojazdów; trasy sprzedają tam, gdzie płacą najwięcej; nowe zestawienie Finanse w zakładce Firma.' });
      }
      return s;
    }
      if (s && s.v === 1) return parseSave(migrate(s));
  } catch (e) {}
  return null;
}
function load(key = SAVE_KEY) { try { return parseSave(localStorage.getItem(key)); } catch (e) { return null; } }
function save() { if (!S) return; try { S.last = Date.now(); localStorage.setItem(SAVE_KEY, JSON.stringify(S)); } catch (e) {} cloudSave(false); }

// ================== EKONOMIA ==================
function priceAt(g, sat, d) { return G[g].p * d * clamp(Math.exp(-sat / SC(g)), .15, 3); }
function price(g, s = S) { const m = s.m[g]; return priceAt(g, m.sat, m.d); }
function sellPrice(g, q, s = S) { const m = s.m[g]; return priceAt(g, m.sat + q / 2, m.d) * (1 + .04 * s.perk.sell); }
function buyPrice(g, q, s = S) { const m = s.m[g]; return priceAt(g, m.sat - q / 2, m.d) * 1.15; }
function add(L, g, q) { const p = putL(L, g, q); if (q - p > 1e-9) { L.yard = L.yard || {}; L.yard[g] = (L.yard[g] || 0) + q - p; } }
const T = lid => TYPE[LOC[lid].t];
// ===== DZIAŁKI =====
const PSZ = [{ n: 'Mała', k: 1, m: 25, i: '▫️', med: 5000 }, { n: 'Średnia', k: 3, m: 60, i: '◻️', med: 15000 }, { n: 'Duża', k: 8, m: 150, i: '⬜', med: 40000 }]; // med — przyłącza (prąd, woda, droga)
const PLIM = { w: [6, 10, 5], m: [14, 6, 2] }; // limit działek gracza w jednej miejscowości: małe / średnie / duże
const PMAX = 5;                                  // maks. poziom działki = maks. liczba budynków
const HEAVY = new Set(['drzew', 'metal', 'plast', 'chem', 'papier', 'elektr', 'mech']);
const REQ = t => t === 'gar' ? 0 : (B[t].sz ?? (HEAVY.has(B[t].d) ? 2 : 1)); // minimalny rozmiar działki
const VCLS = { van: 0, truck: 1, tir: 2, law4: 1, law8: 2, law12: 2 };     // pojazd → minimalny rozmiar działki z garażem
const plots = L => L.P || (L.P = []);
const pSide = p => PSZ[p.sz].m * (1 + .25 * ((p.lv || 1) - 1)); // bok działki w metrach
// v0.43: cena gruntu za m² wg wielkości miejscowości (wieś ~30–60 zł/m², miasto ~100–330 zł/m²), nigdy drożej niż przed zmianą
const m2Of = lid => { const t = LOC[lid].t, f = TIERS[tierOf(LOC[lid].cc)].land, sq = Math.sqrt(popOf(lid));
  return Math.min(t === 'w' ? 4 + .05 * sq : 6 + .09 * sq, T(lid).land * 8 / 22500) * f; };
const plotCost = (lid, sz) => r2(Math.min(m2Of(lid) * PSZ[sz].m * PSZ[sz].m + PSZ[sz].med, landOf(lid) * PSZ[sz].k));
const pSizeCost = (lid, p) => plotCost(lid, p.sz + 1) - plotCost(lid, p.sz);
const pAF = lv => Math.pow(1 + .25 * ((lv || 1) - 1), 2);                                   // powierzchnia działki względem poz. 1
const pLvCost = (lid, p) => r2(m2Of(lid) * PSZ[p.sz].m * PSZ[p.sz].m * (pAF(p.lv + 1) - pAF(p.lv)) * 1.1); // dokupienie gruntu (+10% przygotowanie)
const pVal = (lid, p) => plotCost(lid, p.sz) * pAF(p.lv) * .6 + (p.mg ? MAGC[p.sz] * .5 * magCapP(p) / MAGB[p.sz] : 0);
const pItems = (L, p) => [...(p.g ? ['gar'] : []), ...(p.mg ? ['mag'] : []), ...(p.pk ? ['park'] : []), ...L.bld.filter(b => b.p === p.id)];
// ----- parking dla pracowników: miejsca = ludzie na największej zmianie +10% (w całym kompleksie), działa tylko z wjazdem z ulicy -----
const PKB = [40, 150, 500], PKMAX = 5;
const pkCap = p => p && p.pk ? PKB[p.sz] * p.pk : 0;
const pkUpCost = (lid, p) => r2(PKB[p.sz] * (25 * m2Of(lid) * 1.6 + 300)); // każdy poziom: kolejne miejsca (asfalt, linie, oświetlenie)
const wjLen = (p, sd) => p.rd && p.rd.sd === sd ? p.rd.L : 15 + (hashS('wj' + p.id + ':' + sd) % 90); // metry drogi dojazdowej do ulicy (przy przyciągniętej — zmierzona)
const wjCost = (lid, p, sd) => r2(6000 + wjLen(p, sd) * 180);
let PKV = 0; const PKM = new WeakMap();
function pkStat(L) { // per kompleks: { need, cap, eff (gdy jest wjazd), wj }
  const k = (S ? S.hour : 0) + ':' + PKV, c = PKM.get(L); if (c && c.k === k) return c.m;
  const M = cxMap(L), m = {}, E = id => m[id] || (m[id] = { need: 0, cap: 0, wj: 0 });
  for (const b of L.bld) if (B[b.t] && b.p != null) E(M[b.p] ?? b.p).need += ((b.wk || 0) + (b.waU || 0)) / 3 * 1.1;
  for (const p of plots(L)) { const e = E(M[p.id] ?? p.id); e.cap += pkCap(p); if (p.wj != null) e.wj = 1; }
  for (const id in m) { m[id].need = Math.ceil(m[id].need - 1e-6); m[id].eff = m[id].wj ? m[id].cap : 0; }
  PKM.set(L, { k, m, M }); return m;
}
const pkOf = (lid, b) => { const L = S && S.L[lid]; if (!L || b.p == null) return null; const m = pkStat(L), M = PKM.get(L).M; return m[M[b.p] ?? b.p] || null; };
const pkPen = (lid, b) => { if (!S || S.clock < (S.pkG || 0)) return 0; const e = pkOf(lid, b); if (!e || e.need <= 0) return 0; return 15 * (1 - Math.min(1, e.eff / e.need)); };
// magazyny: pojemność w tonach wg rozmiaru działki, 10 poziomów (×10 od poz. 1 do 10)
const MAGB = [300, 3000, 30000], MAGC = [90000, 700000, 5000000], MAGMAX = 10; // v0.43: budowa −40%
const magCapP = p => p.mg ? MAGB[p.sz] * Math.pow(10, (p.mg - 1) / (MAGMAX - 1)) : 0;
const magUpCost = p => r2(MAGC[p.sz] * (MAGB[p.sz] * Math.pow(10, p.mg / (MAGMAX - 1)) - magCapP(p)) / MAGB[p.sz] * .8); // za dobudowaną pojemność
// ===== SKŁADY: każdy zakład ma swój skład (~4 h produkcji), magazyny na działkach, plac ze starym towarem =====
const CBM = new Map();
const capB = b => { const k = b.t + ':' + b.l; let v = CBM.get(k); if (v === undefined) { v = Math.max(1, 4 * capQ(b.t, b.l) * (Object.entries(B[b.t].out).reduce((a, [g, v]) => a + v * G[g].w, 0) + Object.entries(B[b.t].in || {}).reduce((a, [g, v]) => a + v * G[g].w, 0))); CBM.set(k, v); } return v; };
const invW = inv => Object.entries(inv).reduce((a, [g, q]) => a + q * (G[g] ? G[g].w : 0), 0);
const STC = new WeakMap(), STP = new WeakMap(); // w czasie jednego kroku produkcji składy miejscowości się nie zmieniają — liczymy raz
function stores(L) {
  const c = STC.get(L); if (c) return c;
  const a = [];
  for (const b of L.bld) if (B[b.t]) a.push({ k: 'b', id: 'b' + b.id, o: b, inv: b.inv || (b.inv = {}), cap: capB(b), n: B[b.t].n });
  for (const p of plots(L)) if (p.mg) a.push({ k: 'm', id: 'm' + p.id, o: p, inv: p.inv || (p.inv = {}), cap: magCapP(p), n: `Magazyn poz. ${p.mg} (${PSZ[p.sz].n.toLowerCase()} dz.)` });
  if (L.yard && Object.keys(L.yard).length) a.push({ k: 'y', id: 'y', inv: L.yard, cap: 0, n: 'Plac (towar bez składu)' });
  return a;
}
const stById = (L, id) => L ? stores(L).find(st => st.id === id) : null;
const stFreeOf = st => Math.max(0, st.cap - invW(st.inv));
const invOf = (L, g) => L ? stores(L).reduce((a, st) => a + (st.inv[g] || 0), 0) : 0;
function invAll(L) { const r = {}; if (L) for (const st of stores(L)) for (const g in st.inv) r[g] = (r[g] || 0) + st.inv[g]; return r; }
const KO = { y: 0, m: 1, b: 2 };
function takeL(L, g, q, pref, why) { // bierze z: wybranego składu, placu, magazynów, innych zakładów w miejscowości
  const ss = stores(L).slice().sort((a, b) => (b.id === pref) - (a.id === pref) || KO[a.k] - KO[b.k]); let got = 0;
  for (const st of ss) { if (got >= q - 1e-12) break; const h = st.inv[g] || 0; if (h <= 0) continue; const t = Math.min(h, q - got); st.inv[g] = h - t; if (st.inv[g] < 1e-9) delete st.inv[g]; got += t; if (why) mLog(st.o, g, t, 'out', why); }
  return got;
}
const inCap = (b, g) => 4 * capQ(b.t, b.l) * (((B[b.t] || {}).in || {})[g] || 0); // skład zakładu mieści każdego wsadu na 4 h pracy — jeden wsad nie zajmie miejsca innym
const stRoomG = (st, g) => { let r = stFreeOf(st) / G[g].w; if (st.k === 'b') { const d = B[st.o.t]; if (d && d.in && d.in[g]) r = Math.min(r, inCap(st.o, g) - (st.inv[g] || 0)); } return Math.max(0, r); };
// ruch towaru w składzie (przywiezione, wywiezione, zabrane przez zakład) — widać w Magazynie, łączone w okna do 6 h
const ML_MAX = 8, ML_WIN = 6 * 36e5; // ml — pojazdy i import, mi — wewnątrz miejscowości (dowóz do zakładu, produkcja, nadmiar)
function mLog(o, g, q, k, n, int) { if (!o || !S || !(q > 1e-9) || !G[g]) return; const f = int ? 'mi' : 'ml', a = o[f] || (o[f] = []), c = S.clock;
  for (let i = a.length - 1; i >= Math.max(0, a.length - 10); i--) { const e = a[i]; if (e.g === g && e.k === k && e.n === n && c - e.t0 < ML_WIN) { e.q += q; e.t = c; return; } }
  a.push({ t0: c, t: c, g, q, k, n }); if (a.length > ML_MAX) a.splice(0, a.length - ML_MAX); }
function putL(L, g, q, pref, only, why, noLog) { // kładzie do: wybranego składu, potem do magazynów (only — tylko do wybranego); why — kto przywiózł (do historii)
  const ss = stores(L).filter(st => st.k !== 'y' && (st.id === pref || (!only && st.k === 'm'))).sort((a, b) => (b.id === pref) - (a.id === pref)); let put = 0;
  for (const st of ss) { if (put >= q - 1e-12) break; const room = stRoomG(st, g); if (room <= 0) continue; const t = Math.min(room, q - put); st.inv[g] = (st.inv[g] || 0) + t; put += t; if (why && st.id !== noLog) mLog(st.o, g, t, 'in', why, noLog !== undefined || /\(nadmiar/.test(why)); }
  return put;
}
// ----- działki: wsad z tej samej działki od razu, z innej — dowozi wózek zakładu (czas przejazdu + mała opłata) -----
// połączone działki = jeden kompleks (wsad od razu w całym kompleksie); działka dołączona ma att = { to: id działki, sd: 0 płn. / 1 wsch. / 2 płd. / 3 zach. }
function cxMap(L) { const P = plots(L), by = {}, m = {}; for (const p of P) by[p.id] = p;
  for (const p of P) { let q = p, n = 0; while (q.att && by[q.att.to] && n++ < 30) q = by[q.att.to]; m[p.id] = q.id; } return m; }
const stPlot = (st, M) => { const id = st.k === 'b' ? st.o.p : st.k === 'm' ? st.o.id : null; return id == null ? null : M && M[id] != null ? M[id] : id; };
const locSt = (L, b) => { const m = STP.get(L); if (m && b.p != null) return m.P[m.M[b.p] ?? b.p] || []; const M = cxMap(L), k = M[b.p] ?? b.p; return stores(L).filter(st => st.k !== 'y' && (b.p == null || stPlot(st, M) === k)); }; // bez numeru działki (stare zapisy) — jak dawniej
const locQ = (L, b, g) => locSt(L, b).reduce((a, st) => a + (st.inv[g] || 0), 0);
function takeLoc(L, b, g, q) { const own = 'b' + b.id; let got = 0;
  for (const st of locSt(L, b).sort((x, y) => (y.id === own) - (x.id === own) || KO[x.k] - KO[y.k])) { if (got >= q - 1e-12) break; const h = st.inv[g] || 0; if (h <= 0) continue; const t = Math.min(h, q - got); st.inv[g] = h - t; if (st.inv[g] < 1e-9) delete st.inv[g]; got += t; if (st.id !== own) mLog(st.o, g, t, 'use', B[b.t].n, 1); }
  return got; }
const trOf = (L, b) => (L.tr || []).filter(x => x.b === b.id);
const trIn = (L, b, g) => trOf(L, b).reduce((a, x) => a + (x.g === g ? x.q : 0), 0);
const TR_V = 25, TR_MIN = 10; // wózek/ciągnik: 25 km/h po terenie, 10 min załadunek i rozładunek
const trMin = km => TR_MIN + km / TR_V * 60;
const trFee = (tn, km) => 3 + .4 * tn * Math.max(.3, km); // $ za kurs między działkami
const TRQ = 10 * 6e4; // dowóz między działkami: sprawdzany co 10 min, przyjeżdża w pełnych 10 minutach (mniej kroków symulacji)
function trFeed(s, lid, L) { // zakład sam ściąga brakujący wsad z innych działek tej miejscowości (najbliżej najpierw)
  const dT = s.clock - (L.trT || 0); if (dT >= 0 && dT < TRQ) return; L.trT = s.clock;
  const prodM = 1 + .08 * s.perk.prod; let fee = 0; const SL = stores(L), trs = L.tr || [];
  for (const b of L.bld) { const d = B[b.t]; if (!d || !d.in || b.off || b.p == null) continue;
    const own = SL.find(st => st.id === 'b' + b.id), ph = capQ(b.t, b.l) * prodM * (b.pw || 1) * Math.max(.3, staffF(b)); if (!own || !(ph > 0)) continue;
    for (const g in own.inv) { const q = own.inv[g] || 0; if (q <= 1e-9 || !G[g]) continue; // nadmiar wsadu i obcy towar ze składu zakładu → do magazynu (żeby było miejsce na brakujący wsad)
      const ex = d.in[g] ? q - inCap(b, g) * 1.02 : d.out[g] ? 0 : q; if (ex <= 1e-6) continue;
      own.inv[g] = q - ex; const put = putL(L, g, ex, undefined, false, `${d.n} (nadmiar ze składu zakładu)`); own.inv[g] += ex - put; if (put > 1e-9) mLog(b, g, put, 'out', 'do magazynu (nadmiar)', 1); if (own.inv[g] < 1e-9) delete own.inv[g]; }
    const mine = trs.filter(x => x.b === b.id); let bp = null, free = stFreeOf(own) - mine.reduce((a, x) => a + x.q * G[x.g].w, 0);
    for (const g in d.in) { if (!G[g] || free <= 1e-6) continue; const need = d.in[g] * ph, have = locQ(L, b, g) + mine.reduce((a, x) => a + (x.g === g ? x.q : 0), 0); if (have >= need * 2) continue;
      let want = Math.min(need * 4 - have, free / G[g].w, inCap(b, g) - (own.inv[g] || 0) - mine.reduce((a, x) => a + (x.g === g ? x.q : 0), 0)); if (want <= 1e-6) continue;
      const CM = (STP.get(L) || {}).M || cxMap(L), bk = CM[b.p] ?? b.p, srcs = SL.filter(st => (st.inv[g] || 0) > 1e-6 && !(st.k !== 'y' && stPlot(st, CM) === bk)); if (!srcs.length) continue;
      if (!bp) bp = posOf(lid, b);
      for (const { st, km } of srcs.map(st => { const q = stPos(lid, st); return { st, km: kmLL(bp[0], bp[1], q[0], q[1]) }; }).sort((x, y) => x.km - y.km)) { if (want <= 1e-6) break;
        const q = Math.min(want, st.inv[g]); st.inv[g] -= q; if (st.inv[g] < 1e-9) delete st.inv[g]; mLog(st.o, g, q, 'out', `→ ${d.n} (dowóz wewnętrzny)`, 1);
        { const f1 = trFee(q * G[g].w, km); fee += f1; pxAdd(s, g, 't', f1, 0); } free -= q * G[g].w; want -= q;
        const t = Math.ceil((s.clock + trMin(km) * 6e4) / TRQ) * TRQ, fn = st.k === 'b' ? st.n : st.k === 'm' ? 'magazyn' : 'plac', ex = (L.tr || []).find(x => x.b === b.id && x.g === g && x.t === t);
        if (ex) ex.q += q; else (L.tr = L.tr || []).push({ b: b.id, g, q, fn, km: Math.round(km * 100) / 100, t }); } } }
  if (fee > 0) { payC(s, curOf(lid), fee); fin(s, 'wewn', -fee); }
}
function trArrive(s) { // dowóz między działkami dotarł do zakładu
  for (const lid in s.L) { const L = s.L[lid]; if (!L.tr || !L.tr.length) continue;
    L.tr = L.tr.filter(x => { if (x.t > s.clock) return true; const b = L.bld.find(y => y.id === x.b);
      if (b) { b.inv = b.inv || {}; b.inv[x.g] = (b.inv[x.g] || 0) + x.q; mLog(b, x.g, x.q, 'in', `← ${x.fn} (dowóz wewnętrzny)`, 1); } else { const put = putL(L, x.g, x.q); if (x.q - put > 1e-9) (L.yard = L.yard || {})[x.g] = (L.yard[x.g] || 0) + x.q - put; } return false; }); }
}
const stoRoom = (L, g) => L ? stores(L).reduce((a, st) => a + (st.k === 'm' || (st.k === 'b' && B[st.o.t].out[g]) ? st.cap : 0), 0) : 0; // ile ton towaru g zmieszczą składy w miejscowości
function fullNeed(s, lid) { // ile ton czekają trasy „pełny ładunek” z tej miejscowości (wg towaru)
  const n = {}; for (const v of [...s.veh, ...s.ships]) { const r = v.r; if (r && r.full && r.pk && r.pk.k === 'st' && r.pk.lid === lid && G[r.g]) n[r.g] = Math.max(n[r.g] || 0, Math.min(r.want || Infinity, uCapG(v, !v.k, r.g)) * G[r.g].w); }
  return n;
}
const stCap = (s, lid) => s.L[lid] ? stores(s.L[lid]).reduce((a, st) => a + st.cap, 0) : 0;
const stUsed = (s, lid) => s.L[lid] ? stores(s.L[lid]).reduce((a, st) => a + (st.k === 'y' ? 0 : invW(st.inv)), 0) : 0;
const stFree = (s, lid) => s.L[lid] ? stores(s.L[lid]).filter(st => st.k === 'm').reduce((a, st) => a + stFreeOf(st), 0) : 0;
function stPos(lid, st) { // punkt załadunku na mapie
  if (!st || st.k === 'y' || !S) return [LOC[lid].la, LOC[lid].lo];
  if (st.k === 'b') return posOf(lid, st.o);
  const it = pItems(S.L[lid], st.o), q = pLayout(st.o, it.length)[it.indexOf('mag')]; return q ? [q[0], q[1]] : [st.o.la, st.o.lo];
}
const pUsed = (L, p) => pItems(L, p).length;
const pFree = (L, p) => p.lv - pUsed(L, p);
const pCount = (L, sz) => L ? plots(L).filter(p => p.sz === sz).length : 0;
const pName = p => `${PSZ[p.sz].n} działka`;
function syncGar(L) { L.gar = plots(L).reduce((a, p) => a + (p.g || 0), 0); }
const garCls = (s, lid) => { const L = s.L[lid]; return L ? plots(L).filter(p => p.g).reduce((a, p) => Math.max(a, p.sz), -1) : -1; };
const GAR_BUILD = [50000, 120000, 250000];                                         // garaż wg działki ($): ok. 200 tys. / 480 tys. / 1 mln zł
const garCost = p => GAR_BUILD[p ? p.sz : 0];
const garUpP = p => r2(GAR_BUILD[p.sz] * .6 * (1 + .05 * (p.g - 1)));              // kolejne miejsca: prawie stała cena za poziom
function pickPlot(L, t, want) { // działka na nowy budynek: wybrana albo najmniejsza pasująca z wolnym miejscem
  if (!L) return null; const r = REQ(t), ok = p => p.sz >= r && pFree(L, p) > 0;
  const w = plots(L).find(p => p.id == want); if (w && ok(w)) return w;
  return plots(L).filter(ok).sort((a, b) => a.sz - b.sz)[0] || null;
}
// zapis sprzed działek: każdy budynek dostaje działkę pasującą do swojego rozmiaru, garaż — wg największego pojazdu
function migPlots(s) {
  for (const lid in s.L) {
    const L = s.L[lid], P = L.P = []; if (!LOC[lid]) continue;
    for (const b of L.bld) {
      if (!B[b.t]) continue;
      if (!(isFinite(b.la) && isFinite(b.lo))) [b.la, b.lo] = autoPos(lid, b.id);
      const p = { id: s.nid++, sz: REQ(b.t), lv: 1, la: b.la, lo: b.lo, g: 0 }; P.push(p); b.p = p.id;
    }
    if (L.gar) {
      const gp = L.gpos || autoPos(lid, 'gar'), cls = s.veh.filter(v => v.home === lid).reduce((a, v) => Math.max(a, VCLS[v.k] || 0), 0);
      P.push({ id: s.nid++, sz: cls, lv: 1, la: gp[0], lo: gp[1], g: L.gar });
    }
    L.x = 0; delete L.gpos; syncGar(L);
  }
  s.pl = 1;
  s.news = s.news || []; s.news.unshift({ h: s.hour || 0, t: 'Aktualizacja: działki! Każdy zakład i garaż stoi teraz na własnej działce z płotem. Nowe budynki stawiasz na kupionych działkach.' });
}

// mnożnik ceny towaru w danym państwie (surowce tańsze tam, gdzie ich dużo; produkty droższe w bogatych krajach)
const CPF = {};
function cpf(cc, g) {
  const k = cc + g; if (CPF[k]) return CPF[k];
  let f = 1 + ((hashS(k) % 13) - 6) / 100;
  if (ISRAW(g)) f *= Math.pow(1 / (cRes(cc)[g] || 1), .6);
  else f *= HI.has(cc) ? 1.12 : MID.has(cc) ? 1 : .88;
  return CPF[k] = f;
}
const lpf = (lid, g) => cpf(LOC[lid].cc, g);
// ===== RYNKI LOKALNE =====
// cena w miejscowości = cena światowa × państwo × odległość od producentów × miasto/wieś × nasycenie lokalne (zależne od liczby mieszkańców)
const popOf = lid => Math.max(300, (LOC[lid] && LOC[lid].pop) || 3000);
const LD = (lid, g) => SC(g) * clamp(Math.pow(popOf(lid) / 1e6, .8) * .5, .003, 2.5); // głębokość rynku lokalnego
const INDUS = ['CN', 'DE', 'US', 'JP', 'KR', 'IN', 'IT', 'FR', 'BR', 'PL', 'TR', 'MX', 'RU', 'GB', 'ES', 'CZ', 'TH', 'VN'];
const HUB = {};
function hubs(g) { // ośrodki produkcji towaru: kraje bogate w surowiec albo przemysłowe
  if (HUB[g]) return HUB[g];
  const raw = ISRAW(g), pts = ctryPts().filter(l => raw ? (cRes(l.cc)[g] || 1) >= 1.2 : INDUS.includes(l.cc));
  return HUB[g] = (pts.length ? pts : ctryPts().filter(l => INDUS.includes(l.cc))).map(l => [l.la, l.lo]);
}
const DFC = {};
function distF(lid, g) { // daleko od producentów = drożej (do +35%), blisko = taniej (−15%)
  const k = lid + g; if (DFC[k]) return DFC[k];
  const l = LOC[lid]; let d = Infinity;
  for (const [la, lo] of hubs(g)) d = Math.min(d, kmLL(l.la, l.lo, la, lo));
  for (const o of OTH) for (const p of o.p || []) if ((p.b || []).some(t => B[t] && B[t].out[g]) && p.la) d = Math.min(d, kmLL(l.la, l.lo, p.la, p.lo));
  if (S) for (const id in S.L) if (S.L[id].bld.some(b => B[b.t].out[g])) d = Math.min(d, km(lid, id));
  return DFC[k] = .85 + .5 * (1 - Math.exp(-d / 1500));
}
// ===== KRYZYSY I BOOMY: wspólne dla wszystkich graczy — losowanie z zegara gry co 6 h (każdy gracz liczy to samo) =====
const CR_SLOT = 6 * 36e5, CR_BACK = 32; // sloty wstecz (8 dób)
const CR_ECO = ['PL', 'PL', 'PL', 'DE', 'DE', 'DE', 'FR', 'GB', 'IT', 'ES', 'NL', 'BE', 'CZ', 'SK', 'AT', 'SE', 'UA', 'RO', 'HU', 'TR', 'US', 'CA', 'MX', 'BR', 'AR', 'CN', 'JP', 'KR', 'IN', 'ID', 'AU', 'ZA', 'NG', 'EG', 'SA', 'RU'];
const CR_WHY = { krach: ['nadprodukcja', 'spadek popytu', 'tani import z Azji', 'zapchane magazyny hurtowni', 'nowa technologia — taniej produkują', 'rekordowe zbiory', 'odwołane zamówienia'],
  boom: ['susza', 'strajk w zakładach', 'awaria dużej fabryki', 'wojna handlowa i cła', 'nagły popyt z Chin', 'blokada szlaku morskiego', 'pożar w rafinerii'],
  rec: ['recesja', 'kryzys bankowy', 'krach na giełdzie', 'wysokie stopy procentowe', 'kryzys energetyczny', 'kryzys zadłużenia'] };
const crR = (k, i) => { let h = hashS(`kryzys:${i}:${k}`); h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16; return (h >>> 0) / 4294967296; }; // wymieszany hash — każdy los niezależny
function crGen(k) { // wydarzenie, które zaczyna się w slocie k (albo null)
  const r = crR(k, 0), t0 = k * CR_SLOT, pk = (a, i) => a[Math.floor(crR(k, i) * a.length) % a.length];
  if (r < .04) { const z = crR(k, 1), sc = z < .15 ? 'w' : z < .65 ? 'c' : 'cc', v = sc === 'w' ? null : sc === 'c' ? pk(['eu', 'eu', 'eu', ...CONT.map(c => c.id)], 2) : pk(CR_ECO, 2), d = 3 + Math.floor(crR(k, 3) * 5);
    return { id: 'cr' + k, k, ty: 'rec', sc, v, f: (sc === 'w' ? .85 : .8) + crR(k, 4) * .1, t0, t1: t0 + d * 864e5, gs: [], why: pk(CR_WHY.rec, 5) }; } // recesja: świat / kontynent (Europa częściej) / państwo
  if (r < .04 + .12) { const boom = crR(k, 1) < .45, n = 1 + Math.floor(crR(k, 2) * crR(k, 2) * 4), gs = [];
    for (let i = 0; gs.length < n && i < 12; i++) { const g = pk(GK, 10 + i); if (!gs.includes(g)) gs.push(g); }
    const d = 1 + Math.floor(crR(k, 4) * 5), w = crR(k, 5) < .6;
    return { id: 'cr' + k, k, ty: boom ? 'boom' : 'krach', sc: w ? 'w' : 'c', v: w ? null : pk(CONT, 6).id, f: boom ? 1.3 + crR(k, 3) * .7 : .4 + crR(k, 3) * .3, t0, t1: t0 + d * 864e5, gs, why: pk(CR_WHY[boom ? 'boom' : 'krach'], 7) }; }
  return null;
}
let CRA = { h: -1, a: [] };
function crAct(s) { // trwające teraz wydarzenia (pamięć na godzinę)
  const t = (s && s.clock) || gNow(), h = Math.floor(t / 36e5); if (CRA.h === h) return CRA.a;
  const k0 = Math.floor(t / CR_SLOT), a = [];
  for (let k = k0 - CR_BACK; k <= k0; k++) { const e = crGen(k); if (e && e.t0 <= t && t < e.t1) { const fd = Math.min(1, (e.t1 - t) / (12 * 36e5)); e.fe = 1 + (e.f - 1) * fd; a.push(e); } }
  CRA = { h, a }; return a;
}
function crFc(k) { // prognoza analityków dla slotu k: większość wydarzeń zapowiadają 12–36 h wcześniej, ale czasem straszą na wyrost (to się nie wydarzy)
  const e = crGen(k), t0 = k * CR_SLOT, tp = t0 - (12 + crR(k, 30) * 24) * 36e5, pk = (a, i) => a[Math.floor(crR(k, i) * a.length) % a.length];
  if (e) { if (crR(k, 31) > .7) return null; // niespodzianka — bez zapowiedzi
    return { id: 'fc' + k, k, real: 1, ty: e.ty, gs: e.gs, sc: e.sc, v: e.v, f: e.f * (1 + (crR(k, 32) - .5) * .2), conf: Math.round(55 + crR(k, 33) * 35), tp, t0 }; }
  if (crR(k, 34) >= .05) return null;
  const rec = crR(k, 35) < .15, boom = crR(k, 36) < .5, n = 1 + Math.floor(crR(k, 37) * crR(k, 37) * 3), gs = [];
  if (!rec) for (let i = 0; gs.length < n && i < 10; i++) { const g = pk(GK, 50 + i); if (!gs.includes(g)) gs.push(g); }
  const w = crR(k, 38) < .6;
  return { id: 'fc' + k, k, real: 0, ty: rec ? 'rec' : boom ? 'boom' : 'krach', gs, sc: rec ? 'c' : w ? 'w' : 'c', v: rec || !w ? pk(['eu', 'eu', ...CONT.map(c => c.id)], 39) : null,
    f: rec ? .85 : boom ? 1.3 + crR(k, 40) * .7 : .4 + crR(k, 40) * .3, conf: Math.round(40 + crR(k, 41) * 35), tp, t0 };
}
let CRF2 = { h: -1, a: [] };
function crFcAct(s) { const t = (s && s.clock) || gNow(), h = Math.floor(t / 36e5); if (CRF2.h === h) return CRF2.a; const k0 = Math.floor(t / CR_SLOT), a = [];
  for (let k = k0 + 1; k <= k0 + 7; k++) { const f = crFc(k); if (f && f.tp <= t && t < f.t0) a.push(f); } CRF2 = { h, a }; return a; }
const crIn = (e, l) => !!l && (e.sc === 'w' || (e.sc === 'c' ? l.c === e.v : l.cc === e.v));
function crF(s, lid, g) { const a = crAct(s); if (!a.length) return 1; const l = LOC[lid]; let f = 1; for (const e of a) if ((e.ty === 'rec' || e.gs.includes(g)) && crIn(e, l)) f *= e.fe; return f; }
const lBase = (s, lid, g) => price(g, s) * cpf(LOC[lid].cc, g) * distF(lid, g) * T(lid).sell * crF(s, lid, g);
// ===== FIRMY (odbiorcy w miejscowościach) =====
const GF = { // jakie towary kupuje dany typ firmy
  food: ['chleb', 'ser', 'wedliny', 'filety', 'soki', 'piwo', 'wino', 'wodka', 'czekolada', 'ciastka', 'lody', 'olej', 'cukier', 'maka', 'jaja', 'mleko'],
  agro: ['zboze', 'ziemniaki', 'buraki', 'rzepak', 'owoce', 'winogrona', 'chmiel', 'bydlo', 'swinie', 'drob', 'jaja', 'mleko'],
};
const FT = {
  sklep:    { n: 'Sklep spożywczy',        w: 4, min: 0,    g: ['chleb', 'ser', 'wedliny', 'filety', 'soki', 'piwo', 'wino', 'wodka', 'czekolada', 'ciastka', 'lody', 'olej', 'cukier', 'maka', 'jaja', 'mleko'] },
  skup:     { n: 'Skup płodów rolnych',    w: 3, min: 0,    g: GF.agro },
  stacja:   { n: 'Stacja paliw',           w: 1, min: 800,  g: ['paliwo'] },
  piek:     { n: 'Piekarnia',              w: 2, min: 0,    g: ['maka', 'cukier', 'jaja', 'mleko', 'olej'] },
  drewno:   { n: 'Skup drewna',            w: 1, min: 0,    g: ['drewno'] },
  hurt:     { n: 'Hurtownia spożywcza',    w: 2, min: 3000, g: GF.food },
  bud:      { n: 'Skład budowlany',        w: 2, min: 2000, g: ['deski', 'sklejka', 'stal', 'kamien', 'farby', 'kable', 'aluminium'] },
  rolnicze: { n: 'Centrum rolnicze',       w: 1, min: 1000, g: ['nawozy', 'pasza', 'traktory', 'opony', 'paliwo'] },
  apteka:   { n: 'Hurtownia farmaceutyczna', w: 1, min: 5000, g: ['leki'] },
  meble:    { n: 'Salon meblowy',          w: 1, min: 10000, g: ['meble'] },
  moda:     { n: 'Sklep odzieżowy',        w: 1, min: 10000, g: ['ubrania', 'buty', 'bizuteria'] },
  ksieg:    { n: 'Hurtownia papiernicza',  w: 1, min: 10000, g: ['ksiazki', 'zabawki', 'papier', 'kartony'] },
  miesne:   { n: 'Zakłady mięsne',         w: 1, min: 10000, g: ['bydlo', 'swinie', 'drob', 'mieso', 'skory'] },
  rtv:      { n: 'Elektromarket',          w: 1, min: 20000, g: ['telefony', 'telewizory', 'komputery', 'agd'] },
  spoz:     { n: 'Zakłady spożywcze',      w: 1, min: 20000, g: ['zboze', 'maka', 'cukier', 'mleko', 'kakao', 'owoce', 'buraki', 'rzepak', 'chmiel', 'winogrona', 'ziemniaki', 'olej'] },
  papier:   { n: 'Zakłady papiernicze',    w: 1, min: 20000, g: ['drewno', 'celuloza', 'papier', 'kartony'] },
  auto:     { n: 'Salon samochodowy',      w: 1, min: 30000, g: ['auta', 'opony', 'rowery'] },
  tekst:    { n: 'Zakłady tekstylne',      w: 1, min: 30000, g: ['bawelna', 'przedza', 'tkanina', 'skory', 'skora', 'kauczuk'] },
  energ:    { n: 'Elektrownia',            w: 1, min: 30000, g: ['wegiel', 'gaz', 'drewno'] },
  jubiler:  { n: 'Jubiler',                w: 1, min: 50000, g: ['bizuteria', 'zloto'] },
  huta:     { n: 'Zakłady metalurgiczne',  w: 1, min: 50000, g: ['ruda', 'wegiel', 'boksyt', 'miedz', 'stal', 'aluminium', 'zloto', 'kamien'] },
  chem:     { n: 'Zakłady chemiczne',      w: 1, min: 50000, g: ['ropa', 'gaz', 'plastik', 'krzem', 'kauczuk', 'nawozy', 'farby', 'opakowania'] },
  elektro:  { n: 'Zakłady elektroniczne',  w: 1, min: 100000, g: ['chipy', 'krzem', 'miedz', 'kable', 'plastik', 'aluminium'] },
  terminal: { n: 'Terminal portowy (eksport)', w: 0, min: 0, g: ['zboze', 'wegiel', 'ruda', 'ropa', 'gaz', 'boksyt', 'miedz', 'drewno', 'kakao', 'bawelna', 'kauczuk', 'rzepak', 'cukier', 'stal', 'paliwo', 'nawozy', 'auta', 'aluminium', 'plastik'] },
  hurtw:    { n: 'Skup hurtowy',           w: 0, min: 0,    g: GK },  // w każdej miejscowości: kupi każdy towar, taniej (ok. 70% ceny), ale dużo
};
const SURN = {
  PL: ['Nowak', 'Kowalski', 'Wiśniewski', 'Wójcik', 'Kamiński', 'Lewandowski', 'Zieliński', 'Szymański', 'Woźniak', 'Dąbrowski', 'Kozłowski', 'Mazur', 'Krawczyk', 'Piotrowski', 'Grabowski', 'Pawlak', 'Michalski', 'Zając', 'Król', 'Wieczorek', 'Jabłoński', 'Majewski', 'Olszewski', 'Stępień'],
  DE: ['Müller', 'Schmidt', 'Schneider', 'Fischer', 'Weber', 'Meyer', 'Wagner', 'Becker', 'Schulz', 'Hoffmann', 'Koch', 'Richter', 'Klein', 'Wolf', 'Neumann', 'Braun'],
  _: ['Smith', 'Martin', 'Garcia', 'Rossi', 'Dubois', 'Silva', 'Jensen', 'Novák', 'Horváth', 'Popescu', 'Ivanov', 'Kim', 'Tanaka', 'Chen', 'Santos', 'Nilsson', 'Lopez', 'Moreau', 'Bianchi', 'Kovač']
};
const FCACHE = {};
function firmsOf(lid) { // deterministyczne firmy w miejscowości; liczba rośnie z liczbą mieszkańców
  if (FCACHE[lid]) return FCACHE[lid];
  const l = LOC[lid], pop = popOf(lid), n = clamp(Math.round(1 + 4.2 * Math.log10(pop / 400)), 1, 32);
  const types = ['sklep', 'skup']; if (pop >= 800) types.push('stacja');
  const elig = Object.keys(FT).filter(k => FT[k].w && pop >= FT[k].min), tw = elig.reduce((a, k) => a + FT[k].w, 0);
  for (let i = 0; types.length < n && i < 300; i++) {
    let x = hashS(lid + ':' + i) % (tw * 100) / 100, k = elig[0]; for (const e of elig) { x -= FT[e].w; if (x < 0) { k = e; break; } }
    if (types.filter(t => t === k).length < (pop > 3e5 ? 4 : pop > 3e4 ? 2 : 1)) types.push(k);
  }
  if (l.port) types.push('terminal');
  types.push('hurtw'); // na końcu — numery istniejących firm się nie zmieniają
  const R = Math.max(.4, townR(l) * .8), sn = SURN[l.cc] || SURN._;
  return FCACHE[lid] = types.map((k, j) => {
    const h = hashS(lid + '#' + j), a = (h % 360) * Math.PI / 180, r = R * (.12 + ((h >>> 9) % 80) / 100);
    return { id: lid + '#' + j, lid, k, gs: FT[k].g, n: k === 'terminal' ? FT[k].n : `${FT[k].n} ${sn[(h >>> 3) % sn.length]}`,
      la: l.la + r / 111 * Math.cos(a), lo: l.lo + r / (111 * Math.cos(l.la * Math.PI / 180)) * Math.sin(a), pm: k === 'terminal' ? .92 : k === 'hurtw' ? .7 : .9 + ((h >>> 5) % 21) / 100 };
  });
}
const nBuy = (lid, g) => firmsOf(lid).filter(f => f.gs.includes(g)).length;
const fDepth = (f, g) => f.k === 'terminal' ? SC(g) * .4 : f.k === 'hurtw' ? Math.max(LD(f.lid, g) * 6, SC(g) * .02) : LD(f.lid, g) * 1.5 / Math.max(1, nBuy(f.lid, g) - 1);
// ===== wspólny rynek: sprzedaż i zakupy wszystkich graczy w firmach komputerowych (Firestore rynek/{miejscowość}) =====
// zapis: {fid: {towar: {godzina gry: ilość}}} — sprzedaż +, zakup −; odczyt: suma z zanikiem 6%/h (jak odbijanie firm), bez własnych wpisów
const MK = {}, MKP = {}, MK_TTL = 5 * 60e3, MK_H = 24;
const mkF = fid => String(fid).replace(/[.\/\[\]*`~]/g, '_');
const mkH = () => Math.floor(((S && S.clock) || gNow()) / HOUR);
function mkGet(lid) { // dane rynku z serwera (cache 5 min, pobierane w tle)
  if (!DB || !USER || !LOC[lid]) return null;
  const m = MK[lid] || (MK[lid] = { d: null, at: 0, busy: false });
  if (!m.busy && Date.now() - m.at > MK_TTL && !document.hidden && online()) {
    m.busy = true;
    DB.collection('rynek').doc(lid).get().then(d => { m.d = d.exists ? d.data() : {}; m.at = Date.now(); m.busy = false; MKC.v++; if (S && (ui.dp || ui.tab === 'magazyn' || ui.tab === 'gielda')) render(false); })
      .catch(() => { m.at = Date.now(); m.busy = false; });
  }
  return m.d;
}
const MKC = { v: 0, c: {} }; // pamięć wyliczeń (unieważniana po pobraniu)
function mkOthers(f, g) { // ile „nasycenia” tej firmy w tym towarze zrobili inni gracze
  if (!f || f.player || !S) return 0;
  const d = mkGet(f.lid); if (!d) return 0;
  const H = mkH(), key = `${f.lid}|${f.id}|${g}`, ck = MKC.c[key]; if (ck && ck.v === MKC.v && ck.H === H) return ck.x;
  const b = d[mkF(f.id)] && d[mkF(f.id)][g], mine = ((S.mkm || {})[key]) || {};
  let x = 0;
  if (b) for (const h in b) { const a = H - +h; if (a >= 0 && a <= MK_H) x += (+b[h] || 0) * Math.pow(.94, a); }
  for (const h in mine) { const a = H - +h; if (a >= 0 && a <= MK_H) x -= mine[h] * Math.pow(.94, a); }
  MKC.c[key] = { v: MKC.v, H, x }; return x;
}
function mkAdd(f, g, q) { // zapisz własną sprzedaż (+) / zakup (−) do wysłania
  if (!f || f.player || !DB || !USER || !q || f.lid == null) return;
  const key = `${f.lid}|${f.id}|${g}`, h = mkH(); (MKP[key] = MKP[key] || {})[h] = (MKP[key][h] || 0) + q;
}
function mkFlush() { // co minutę: paczka do serwera (atomowe dodawanie), czyszczenie starych godzin
  if (!DB || !USER || !S || !online()) return;
  const inc = firebase.firestore.FieldValue.increment, del = firebase.firestore.FieldValue.delete, H = mkH(), by = {};
  for (const key in MKP) { const [lid, fid, g] = key.split('|'); (by[lid] = by[lid] || []).push([key, fid, g, MKP[key]]); }
  for (const lid in by) {
    const doc = {}, sent = by[lid];
    for (const [key, fid, g, hs] of sent) { const fk = mkF(fid), o = ((doc[fk] = doc[fk] || {})[g] = {});
      for (const h in hs) if (Math.abs(hs[h]) > 1e-6) o[h] = inc(+hs[h].toFixed(4));
      const old = MK[lid] && MK[lid].d && MK[lid].d[fk] && MK[lid].d[fk][g]; if (old) for (const h in old) if (H - +h > MK_H) o[h] = del(); }
    for (const [key] of sent) delete MKP[key];
    DB.collection('rynek').doc(lid).set(doc, { merge: true }).then(() => {
      const mm = S.mkm = S.mkm || {}; for (const [key, , , hs] of sent) { const t = mm[key] = mm[key] || {}; for (const h in hs) t[h] = (t[h] || 0) + hs[h]; }
      for (const k in mm) { for (const h in mm[k]) if (H - +h > MK_H) delete mm[k][h]; if (!Object.keys(mm[k]).length) delete mm[k]; }
      if (MK[lid]) MK[lid].at = 0; MKC.v++; // odśwież przy następnym odczycie
    }).catch(() => { for (const [key, , , hs] of sent) { const t = MKP[key] = MKP[key] || {}; for (const h in hs) t[h] = (t[h] || 0) + hs[h]; } });
  }
}
setInterval(mkFlush, 60e3);
document.addEventListener('visibilitychange', () => { if (document.hidden) mkFlush(); });
const mkCrowd = (f, g) => { const x = mkOthers(f, g), dp = fDepth(f, g); return dp > 0 && x / dp > .12; }; // inni gracze mocno tu sprzedają
const fsat = (s, f, g) => (((s.fm || {})[f.id] || {})[g] || 0) + mkOthers(f, g);
const fPrice = (s, f, g, dq = 0) => f.player ? f.price : lBase(s, f.lid, g) * f.pm * clamp(Math.exp(-(fsat(s, f, g) + dq) / fDepth(f, g)), .15, 3);
let ORD = []; // zlecenia skupu innych graczy (Firestore)
function orderFirms(lid) {
  const me = USER && USER.uid;
  return ORD.filter(o => o.lid === lid && o.uid !== me && o.left > 1e-6 && G[o.g]).map(o => ({ id: 'o:' + o.id, lid, k: 'gracz', gs: [o.g], player: true, price: o.price, left: o.left,
    n: `${bName(o.bt) || 'Zakład'} — gracz ${clean(o.name || '?')}`, la: o.la || LOC[lid].la, lo: o.lo || LOC[lid].lo, uid: o.uid }));
}
const firmsAll = lid => [...firmsOf(lid), ...orderFirms(lid)];
const firmById = (lid, id) => id ? firmsAll(lid).find(f => f.id === id) : null;
const buyers = (lid, g) => firmsAll(lid).filter(f => f.gs.includes(g));
function bestFirm(s, lid, g) { let b = null, bp = 0; for (const f of buyers(lid, g)) { const p = fPrice(s, f, g); if (p > bp) { bp = p; b = f; } } return b; }
function lPrice(s, lid, g, dq = 0) { let bp = 0; for (const f of firmsOf(lid)) if (f.gs.includes(g)) bp = Math.max(bp, fPrice(s, f, g, dq)); return bp; }
function sellNPC(s, f, g, q) { // sprzedaż do firmy; najpierw kontrakt (stała cena), reszta po cenie rynkowej firmy
  let rev = 0, qq = q;
  const c = (s.ct || []).find(c => c.fid === f.id && c.g === g && c.st === 'on');
  if (c) { const di = cDay(s, c), left = Math.max(0, c.per - (c.done[di] || 0)), qc = Math.min(qq, left); if (qc > 0) { rev += qc * c.price; c.done[di] = (c.done[di] || 0) + qc; qq -= qc; } }
  if (qq > 0) { rev += fPrice(s, f, g, qq / 2) * qq; const fm = (s.fm = s.fm || {})[f.id] || (s.fm[f.id] = {}); fm[g] = (fm[g] || 0) + qq; s.m[g].sat += qq * .02; mkAdd(f, g, qq); }
  rev *= (1 + .04 * s.perk.sell) * (1 - taxOf(f.lid));
  earnC(s, curOf(f.lid), rev); fin(s, 'sprz', rev); fq(s, 2, g, q); pxAdd(s, g, 's', rev, q); if (s.tut) s.tut.sold = true; return rev;
}
function fxAuto(s, c, usd, why) { // tylko zakupy za granicą: brakującą walutę sprzedawcy wymienia z waluty siedziby (potem z innych), prowizja jak w kantorze
  let need = usd * rate(c, s) - wal(s, c); if (need <= 1e-6) return 0; const hc = homeCur(s), got0 = need;
  const src = Object.keys(s.w).filter(x => x !== c && wal(s, x) > 0).sort((a, b) => (b === hc) - (a === hc) || wal(s, b) / rate(b, s) - wal(s, a) / rate(a, s)), used = [];
  for (const x of src) { if (need <= 1e-6) break; const per = rate(x, s) / rate(c, s) / (1 - SPREAD), take = Math.min(wal(s, x), need * per); if (take <= 0) continue;
    s.w[x] = wal(s, x) - take; const g2 = take / per; s.w[c] = wal(s, c) + g2; need -= g2; used.push(fmtC(take, x)); }
  if (used.length) addNews(s, `💱 Automatyczna wymiana: ${used.join(' + ')} → ${fmtC(got0 - Math.max(0, need), c)} (prowizja ${String(SPREAD * 100).replace('.', ',')}%)${why ? ' — ' + why : ''}`);
  return got0 - Math.max(0, need);
}
const fxCan = (s, c, usd) => totUSD(s) * (1 - SPREAD) + 1e-6 >= usd; // starczy po wymianie wszystkich walut
function buyFrom(s, f, g, q) { // zakup od firmy (hurt, marża 15%); zwraca kupioną ilość
  const c = curOf(f.lid), pu = fPrice(s, f, g, -q / 2) * 1.15;
  if (c !== homeCur(s)) fxAuto(s, c, pu * q, `zakup: ${f.n} (${LOC[f.lid].n})`);
  const can = wal(s, c) / rate(c, s) / pu;
  q = qI(g, fl(Math.min(q, can))); if (q <= 0) return 0;
  payC(s, c, pu * q); fin(s, 'zak', -pu * q); fq(s, 3, g, q); pxAdd(s, g, 'b', pu * q, q); const fm = (s.fm = s.fm || {})[f.id] || (s.fm[f.id] = {}); fm[g] = (fm[g] || 0) - q; s.m[g].sat -= q * .02; mkAdd(f, g, -q); return q;
}
// ===== KONTRAKTY =====
const DAY = 864e5;
const cDay = (s, c) => Math.floor((s.clock - c.t0) / DAY);
const niceQ = v => { const e = Math.pow(10, Math.floor(Math.log10(Math.max(v, 1e-3)))); return Math.max(e, Math.round(v / e) * e); };
const CT_SLOT = 6 * 36e5, CT_MAX = 10; // ile kontraktów naraz // oferta kontraktu wisi 6 h gry; każda firma ma swój rytm, więc oferty zmieniają się cały czas
function offersOf(lid) { // aktualne oferty kontraktów firm w miejscowości
  const now = (S && S.clock) || gNow(), r = [];
  for (const f of firmsOf(lid)) {
    if (f.k === 'terminal' || f.k === 'hurtw') continue;
    const off = hashS(f.id + 'ct') % CT_SLOT, si = Math.floor((now + off) / CT_SLOT);
    if (hashS(f.id + '@' + si) % 3 === 0) continue; // 2 na 3 firmy mają ofertę (v0.57: więcej kontraktów)
    const h = hashS(f.id + '#' + si), g = f.gs[h % f.gs.length], per = niceQ(fDepth(f, g) * .08), days = 3 + (h >>> 4) % 8, t0 = si * CT_SLOT - off;
    r.push({ id: f.id + '@' + si + g, fid: f.id, lid, fn: f.n, g, per, days, price: lBase(S, lid, g) * f.pm * (1.15 + ((h >>> 8) % 11) / 100), from: t0, until: t0 + CT_SLOT });
  }
  return r;
}
function ctDrop(c) { // kontrakt jako cel kursu
  if (c.kind === 'p') return { k: 'f', lid: c.lid, id: c.fid, la: c.la, lo: c.lo, g: c.g, pr: c.price, ct: c.id, n: `📄 ${c.fn} (${LOC[c.lid].n})` };
  const f = firmById(c.lid, c.fid); if (!f) return null;
  return { k: 'f', lid: c.lid, id: c.fid, la: f.la, lo: f.lo, g: c.g, pr: c.price, ct: c.id, n: `📄 ${c.fn} (${LOC[c.lid].n})` };
}
const ctLeft = c => Math.max(0, c.per - (c.done[Math.min(cDay(S, c), c.days - 1)] || 0)); // ile jeszcze dziś
function ctCheck(s) { // rozliczenie dni kontraktów
  for (const c of s.ct || []) {
    if (c.st !== 'on') continue;
    while ((c.ck || 0) < Math.min(cDay(s, c), c.days)) {
      const d = c.ck || 0, miss = Math.max(0, c.per - (c.done[d] || 0));
      if (miss > 1e-6 && c.kind !== 'p') { const pen = miss * c.price * .25; payC(s, curOf(c.lid), pen); fin(s, 'kary', -pen); addNews(s, `Kontrakt ${c.fn}: brak ${uq(miss, c.g)} ${G[c.g].n} — kara ${mL(pen, c.lid)}`); }
      c.ck = d + 1;
    }
    if ((c.ck || 0) >= c.days) { c.st = 'end'; addNews(s, `Kontrakt zakończony: ${c.fn} (${G[c.g].n})`); ctFree(s, c); }
  }
  s.ct = (s.ct || []).filter(c => c.st === 'on' || s.clock - c.t0 < (c.days + 2) * DAY);
}
function sell(s, lid, g, q) {
  const L = s.L[lid]; q = Math.min(q, L.inv[g] || 0);
  if (q <= 0) return 0;
  const rev = sellPrice(g, q, s) * lpf(lid, g) * T(lid).sell * q * (1 - taxOf(lid));
  s.m[g].sat += q; L.inv[g] -= q; if (L.inv[g] < 1e-6) delete L.inv[g];
  earnC(s, curOf(lid), rev); fin(s, 'sprz', rev); fq(s, 2, g, q); pxAdd(s, g, 's', rev, q); if (s.tut) s.tut.sold = true; return rev;
}
function buy(s, lid, g, q) {
  const cost = buyPrice(g, q, s) * lpf(lid, g) * q;
  if (q <= 0 || !canC(s, curOf(lid), cost)) return false;
  payC(s, curOf(lid), cost); fin(s, 'zak', -cost); fq(s, 3, g, q); pxAdd(s, g, 'b', cost, q); s.m[g].sat -= q; add(ensureL(s, lid), g, q); return cost;
}
const taxOf = lid => TIERS[tierOf(LOC[lid].cc)].tax * (typeof S !== 'undefined' && S && sseOn(S, LOC[lid].rg) ? .5 : 1); // strefa ekonomiczna: połowa podatku
const landOf = lid => Math.round(T(lid).land * TIERS[tierOf(LOC[lid].cc)].land);
const hasLic = lid => !!(S && S.lic && S.lic[LOC[lid].cc]);
// ----- BIURA: w każdym państwie (poza krajem siedziby) potrzebne biuro, żeby kupić działkę i budować -----
const homeCC = () => (S && LOC[S.hl] && LOC[S.hl].cc) || '';
const offOf = cc => cc === homeCC() ? { lid: S.hl, hq: 1 } : (S && S.off && S.off[cc]) || null;
const hasOff = lid => !!offOf(LOC[lid].cc);
const canOp = lid => hasLic(lid) && hasOff(lid); // licencja + biuro
const opWhy = lid => !hasLic(lid) ? `Potrzebna licencja: ${cName(LOC[lid].cc)}` : !hasOff(lid) ? `Potrzebne biuro w państwie: ${cName(LOC[lid].cc)}` : '';
const offF = lid => { const l = LOC[lid]; return l.t === 'w' ? .6 : clamp(.8 + Math.log10(Math.max(l.pop || 1e4, 1e4) / 1e5) * .4, .8, 1.8); }; // wieś taniej, wielkie miasto drożej
const offCost = lid => Math.round(licCost(LOC[lid].cc) * .04 * offF(lid) / 100) * 100;
const OFF_N = 3; // osoby w biurze, 1 zmiana 8 h
const offPart = lid => { const l = LOC[lid], cc = l.cc, h = l.t === 'w' ? 4 : clamp(4 + Math.log10(Math.max(l.pop || 1e4, 1e4) / 1e4) * 8, 4, 30); // czynsz = tyle godzin płacy minimalnej na dobę (wieś ~4, metropolia ~25)
  return { rent: minW(cc) * h, staff: OFF_N * wkExp(cc) * 8 * ((typeof S !== 'undefined' && S && S.offK) || 1) }; }; // płace biura: obniżka w kryzysie (S.offK)
const offRent = lid => { const p = offPart(lid); return Math.round((p.rent + p.staff) * 100) / 100; }; // na dobę: czynsz lokalu + 3 osoby w biurze (realne stawki kraju)
function resF(s, lid, g) { // państwo × region × wydarzenia na kontynencie
  const l = LOC[lid]; let f = (cRes(l.cc)[g] || 1) * (rRes(l.rg)[g] || 1);
  for (const e of s.ev) if (e.c === l.c && e.g === g) f *= e.f;
  return f;
}
// mnożnik wydajności zakładu w miejscowości (bez poziomu)
function locF(s, lid, d, g) { const t = T(lid); return d.in ? t.fac : t.raw * resF(s, lid, g); }
const dutyOf = (a, b, g, q) => { const A = LOC[a].cc, B2 = LOC[b].cc; return !q || !g || A === B2 || (EU.has(A) && EU.has(B2)) ? 0 : Math.round(q * price(g) * DUTY); };
function bldValue(b) { return cumCost(b.t, b.l) * .6 + (b.land || 0) * .5; }
function upCost(b) { return b.l >= LVMAX ? Infinity : lvCost(b.t, b.l + 1); }
const xCost = (L, lid) => T(lid).xCost * (L.x + 1);
function worth(s = S) {
  let w = totUSD(s) - debt(s); // minus kredyty
  for (const cc in s.lic || {}) if (cc !== (LOC[s.hl] || {}).cc) w += licCost(cc) * .5;
  for (const lid in s.L) {
    const L = s.L[lid];
    if (L.port) w += PORT_COST * .5;
    for (const p of plots(L)) if (p.g) w += GAR_BUILD[p.sz] * (1 + .6 * (p.g - 1)) * .5;
    for (const p of plots(L)) w += pVal(lid, p);
    for (const b of L.bld) w += bldValue(b);
    const ia = invAll(L); for (const g in ia) w += ia[g] * price(g, s) * .8;
  }
  for (const sh of s.ships) { w += SHIP_COST * .5; if (sh.q) w += sh.q * price(sh.g, s) * .8; }
  for (const v of s.veh) { w += vVal(v) * .5; if (v.q) w += v.q * price(v.g, s) * .8; }
  return w;
}
const spdM = s => 1 + .2 * s.perk.ship;
const DRV_K = .5;   // przejazd pojazdów 2× krótszy: jazda i korki (v0.44), załadunek i rozładunek (v0.45)
function shipHours(s, a, b) { return Math.max(6, Math.round(km(a, b) * 1.3 / (150 * spdM(s)))); }
function shipFee(a, b, tn) { return Math.round(km(a, b) * tn * .004) + 20000; } // fracht ~0,004 $/t·km + opłaty portowe
function vehHours(s, k, a, b) { return Math.ceil(km(a, b) * 1.25 * DRV_K / (VEH[k].spd * spdM(s))) + 1; }
function vehFee(k, a, b) { return Math.round(km(a, b) * 1.6 * VEH[k].fuel) + 50; }
const GSLOT = [2, 3, 4], GARMAX = 10; // miejsca na poziom garażu: mała / średnia / duża działka
const garCap = (s, lid) => s.L[lid] ? plots(s.L[lid]).reduce((a, p) => a + (p.g || 0) * GSLOT[p.sz], 0) : 0;
const garUsed = (s, lid) => s.veh.filter(v => v.home === lid).length;
// ===== TRANSPORT (czas rzeczywisty, prawdziwe drogi) =====
const uCap = (u, ship) => ship ? SHIP_CAP : Math.round(VEH[u.k].cap * (VEH[u.k].sl ? 1 : vUp(u).cap) * 100) / 100; // ładowność w tonach (z ulepszeniami)
const uCapG = (u, ship, g) => !G[g] ? 0 : ship ? uCap(u, ship) / G[g].w : VEH[u.k].sl ? (LAW[g] ? Math.floor(VEH[u.k].sl / LAW[g]) : 0) : LAW[g] ? 0 : uCap(u, ship) / G[g].w; // ile sztuk/jednostek towaru g zabierze naraz
const capTxt = (u, ship) => !ship && VEH[u.k].sl ? `${VEH[u.k].sl} aut` : `${String(uCap(u, ship)).replace('.', ',')} t`;
const noCarry = (u, ship, g) => uCapG(u, ship, g) >= qMin(g) ? '' : LAW[g] ? `${G[g].n} wozi tylko laweta` : `${VEH[u.k].n.replace(/ \(.*/, '')} wozi tylko pojazdy`;
const uName = (u, ship) => ship ? `Statek #${u.id}` : `${VEH[u.k].n} #${u.id}`;
const DIESEL = cc => [1.75, 1.35, 1.05][tierOf(cc)] * (.9 + (hashS('d' + cc) % 21) / 100); // $/l
const WAGE = cc => [28, 12, 5][tierOf(cc)];                                                   // kierowca $/h
const LDPT = { van: 2, truck: .8, tir: .6 }; // min/t: dostawczy ręcznie, ciężarówka i TIR wózkiem widłowym z rampy
const loadMin = (u, ship, tn) => tn <= 0 ? 0 : ship ? 240 + tn / 2000 * 60 : (5 + tn * (LDPT[u.k] || 1)) * DRV_K; // minuty załadunku/rozładunku (v0.49: TIR 25 t — 10 min zamiast 30)
function peakMin(lid, t) { // korki: 7–9 i 15–18 w miastach od 50 tys.
  const h = new Date(t).getHours(), p = popOf(lid);
  return p < 5e4 || !((h >= 7 && h < 9) || (h >= 15 && h < 18)) ? 0 : Math.min(35, 5 + 20 * Math.sqrt(p / 1e6));
}
function tripCost(u, ship, from, kmv, hrs, tn) {
  if (ship) return Math.round(kmv * tn * .004) + 20000;
  const cc = LOC[from].cc; return Math.round(kmv * VEH[u.k].l100 * vUp(u).fuel * (S ? drvF(S, u).f : 1) / 100 * DIESEL(cc)) + 5; // kierowcy na etacie (płace w Kadrach)
}
// trasy po drogach: OSRM (OpenStreetMap), z cache; bez internetu — szacunek
const OSRM = 'https://router.project-osrm.org/route/v1/driving/';
const RTC = {}, RTP = {};
const rkey = (a, b) => [a[0], a[1], b[0], b[1]].map(x => (+x).toFixed(4)).join(',');
function rtGet(key) { if (RTC[key]) return RTC[key]; try { const v = localStorage.getItem('xyx_rt_' + key); if (v) return RTC[key] = JSON.parse(v); } catch (e) {} return null; }
function rtPut(key, r) {
  RTC[key] = r;
  try { localStorage.setItem('xyx_rt_' + key, JSON.stringify(r)); }
  catch (e) { try { Object.keys(localStorage).filter(k => k.startsWith('xyx_rt_')).slice(0, 150).forEach(k => localStorage.removeItem(k)); localStorage.setItem('xyx_rt_' + key, JSON.stringify(r)); } catch (e2) {} }
}
function rtRev(a, b) { // trasa powrotna = odwrócona
  const k2 = rkey(b, a); if (rtGet(k2)) return; const r = rtGet(rkey(a, b)); if (!r) return;
  rtPut(k2, { km: r.km, s: r.s, geo: [...r.geo].reverse(), cf: [...r.cf].reverse().map(x => +(1 - x).toFixed(4)), est: r.est });
}
function estRoute(a, b, ship) { const k = kmLL(a[0], a[1], b[0], b[1]) * (ship ? 1.3 : 1.3); return { km: k, s: k / (ship ? 37 : 60) * 3600, geo: [[a[1], a[0]], [b[1], b[0]]], cf: [0, 1], est: 1 }; }
function fetchRoute(a, b, ship) {
  const key = rkey(a, b), c = rtGet(key); if (c && !c.est) return Promise.resolve(c);
  if (ship) { const r = estRoute(a, b, true); r.est = 0; rtPut(key, r); return Promise.resolve(r); }
  if (RTP[key]) return RTP[key];
  return RTP[key] = fetch(`${OSRM}${a[1]},${a[0]};${b[1]},${b[0]}?overview=full&geometries=geojson&annotations=duration`).then(r => r.json()).then(j => {
    const rt = j.routes && j.routes[0]; if (!rt || !rt.geometry) throw 0;
    const co = rt.geometry.coordinates, du = ((rt.legs[0] || {}).annotation || {}).duration || [];
    let cum = [0]; for (let i = 0; i < du.length; i++) cum.push(cum[i] + du[i]);
    if (cum.length !== co.length) cum = co.map((_, i) => i / Math.max(1, co.length - 1) * rt.duration);
    const st = Math.max(1, Math.ceil(co.length / 400)), geo = [], cf = [], T = rt.duration || 1;
    for (let i = 0; i < co.length; i += st) { geo.push([+co[i][0].toFixed(5), +co[i][1].toFixed(5)]); cf.push(+(cum[i] / T).toFixed(4)); }
    if (cf[cf.length - 1] < 1) { const e = co[co.length - 1]; geo.push([+e[0].toFixed(5), +e[1].toFixed(5)]); cf.push(1); }
    const r = { km: rt.distance / 1000, s: rt.duration, geo, cf }; rtPut(key, r); return r;
  }).catch(() => { const r = estRoute(a, b); RTC[key] = r; return r; }).finally(() => { delete RTP[key]; });
}
function planTimes(s, u, ship, p) { // czasy odcinka (s) i koszt; p: from, to, rt, g, q (ładunek w drodze), ldT / endT (tony załadunku na starcie / pracy na końcu)
  const spd = spdM(s), from = p.from || u.at, ld = loadMin(u, ship, p.ldT || 0) * 60, end = loadMin(u, ship, p.endT || 0) * 60;
  const drive = (ship ? p.rt.km / 37 * 3600 : p.rt.s * VEH[u.k].sf * vUp(u).tm * DRV_K * drvF(s, u).t) / spd;
  const pk = ship || p.rt.km < .3 ? 0 : (peakMin(from, s.clock) + peakMin(p.to, s.clock + (ld + drive) * 1e3)) * 60 * DRV_K;
  const tot = ld + drive + pk + end, tn = p.q && p.g ? p.q * G[p.g].w : 0, duty = tn ? dutyOf(from, p.to, p.g, p.q) : 0;
  return { ld, drive, pk, end, tot, duty, fee: (p.rt.km < .3 && !tn ? 0 : tripCost(u, ship, from, p.rt.km, tot / 3600, tn)) + duty };
}
// punkty odbioru / dostawy: { k: 'st' | 'f' | 'of' | 'o', lid, id, la, lo, n }
const spPos = sp => [sp.la, sp.lo];
const near = (a, b) => a && b && kmLL(a[0], a[1], b[0], b[1]) < .3;
function depart(s, u, ship, p) { // wyjazd odcinka; zwraca koszt albo 0, gdy brak pieniędzy
  const T = planTimes(s, u, ship, p), from = p.from || u.at;
  if (!canC(s, curOf(from), T.fee)) return 0;
  if (T.fee) { payC(s, curOf(from), T.fee); fin(s, 'trans', -T.fee); const gg = u.q > 0 ? u.g : (u.r && u.r.g) || u.wg; if (gg) pxAdd(s, gg, 't', T.fee, u.q > 0 ? u.q : 0); }
  if (!ship && p.rt && p.rt.km) { // licznik kilometrów i przegląd co 15 000 km
    u.odo = (u.odo || 0) + p.rt.km;
    while (u.odo - (u.svc || 0) >= SVC_KM) { u.svc = (u.svc || 0) + SVC_KM; const c = svcCost(u); payC(s, curOf(from), c); fin(s, 'poj', -c);
      addNews(s, `🔧 ${uName(u, false)}: przegląd po ${Math.round(u.svc).toLocaleString('pl-PL')} km — olej silnikowy i filtry, ${mL(c, from)}`); }
  }
  if (T.duty) addNews(s, `Cło ${mL(T.duty, from)}: ${cName(LOC[from].cc)} → ${cName(LOC[p.to].cc)}`);
  const t0 = s.clock;
  Object.assign(u, { st: ship ? 'sail' : 'go', from, to: p.to, a: p.a, b: p.b, rk: rkey(p.a, p.b), km: p.rt.km, g: p.q ? p.g : null, q: p.q || 0,
    job: p.job || null, pk: p.pk || null, dr: p.dr || null, want: p.want || 0, wg: p.wg || null,
    t0, tD: t0 + T.ld * 1e3, tA: t0 + (T.ld + T.drive + T.pk) * 1e3, t1: t0 + T.tot * 1e3, wait: '' });
  if (s.tut && p.dr && p.dr.k !== 'st' && p.q) s.tut.sent = true;
  return T.fee || .001;
}
const legRt = (a, b, ship, fb) => rtGet(rkey(a, b)) || fb || estRoute(a, b, ship);
function goPick(s, u, ship, pk, dr, g, want) { // jazda (pusto) po towar
  const a = u.pos || [LOC[u.at].la, LOC[u.at].lo], b = spPos(pk);
  return depart(s, u, ship, { from: u.at, to: pk.lid, a, b, rt: legRt(a, b, ship), job: 'pick', pk, dr, wg: g, want, endT: want * G[g].w });
}
function goDrop(s, u, ship, ldT) { // jazda z ładunkiem do celu
  const dr = u.dr, a = u.pos || [LOC[u.at].la, LOC[u.at].lo], b = spPos(dr);
  return depart(s, u, ship, { from: u.at, to: dr.lid, a, b, rt: legRt(a, b, ship, u.r && u.r.rt2), job: dr.k === 'st' ? 'unload' : 'sell', g: u.g, q: u.q, dr, ldT, endT: u.q * G[u.g].w });
}
function doPick(s, u, ship) { // odbiór w punkcie: swój skład / zakup u firmy; oferta gracza — rozliczana przez serwer
  const pk = u.pk, g = u.wg, want = qI(g, Math.min(u.want, uCapG(u, ship, g))); let got = 0;
  if (!(want >= qMin(g))) return 0;
  if (pk.k === 'st') { const L = s.L[pk.lid], full = u.r && u.r.full && !(u.r.mag && pk.lid === u.r.mag.lid && pk.id === u.r.mag.id); const one = pkOnly(u.r, pk), av = !L ? 0 : one ? stQ(L, pk.id, g) : invOf(L, g), tk = qI(g, fl(Math.min(want, av))); got = !L || tk < qMin(g) ? 0 : full && av < want - 1e-6 ? 0 : fl(one ? takeSt(L, pk.id, g, tk, uName(u, ship)) : takeL(L, g, tk, pk.id, uName(u, ship))); } // trasa „pełny ładunek”: nie bierze mniej
  else if (pk.k === 'f') { const f = firmById(pk.lid, pk.id); got = f ? buyFrom(s, f, g, want) : 0; if (got) addNews(s, `${uName(u, ship)}: kupiono ${uq(got, g)} ${G[g].n} — ${f.n}`); }
  else if (pk.k === 'of') { (s.pend = s.pend || []).push({ t: 'of', vid: u.id, ship, oid: pk.id, g, q: want, lid: pk.lid }); u.wait = 'rozliczenie z graczem…'; u.pend = 1; return 'async'; }
  else if (pk.k === 'imp') { const x = (s.imp || []).find(y => y.id === pk.id && y.st === 'term'); got = x ? qI(g, fl(Math.min(want, x.left + 1e-6))) : 0;
    if (got > 0) { x.left = fl(x.left - got); addNews(s, `${uName(u, ship)}: odebrano ${uq(got, g)} ${G[g].n} z terminalu ${LOC[x.to].n}`); if (x.left <= 1e-6) { s.imp = s.imp.filter(y => y !== x); imEnd(s, x.id, u); } } }
  if (got > 0) { u.g = g; u.q = got; }
  return got;
}
function bestDrop(s, u, ship, g, q, a, from) { // trasa „najlepszy odbiorca”: największy zysk na godzinę (przychód − paliwo i kierowca w obie strony)
  const L0 = LOC[from]; let best = null, bv = -Infinity;
  for (const id of townsNear(from, ship, 26)) {
    const l = LOC[id]; if (!l || (ship ? !l.port : l.ld !== L0.ld)) continue;
    for (const f of buyers(id, g)) {
      if (f.player && !(f.left > 1e-6)) continue;
      const b = ship ? [l.la, l.lo] : [f.la, f.lo], kmv = Math.max(.5, kmLL(a[0], a[1], b[0], b[1]) * 1.3), hrs = kmv / (ship ? 37 : 60) * (ship ? 1 : VEH[u.k].sf * vUp(u).tm * DRV_K);
      const tn = q * G[g].w, v = (revEst(f, g, q, id) - 2 * tripCost(u, ship, from, kmv, hrs, tn)) / (2 * hrs + 2 * loadMin(u, ship, tn) / 60 + .2);
      if (v > bv) { bv = v; best = f; }
    }
  }
  return best ? { k: 'f', lid: best.lid, id: best.id, la: ship ? LOC[best.lid].la : best.la, lo: ship ? LOC[best.lid].lo : best.lo, g, n: `${best.n} (${LOC[best.lid].n})` } : null;
}
function autoDr(s, u, ship) { // przed jazdą z ładunkiem na trasie „auto”: wybierz najlepszego odbiorcę teraz
  if (!u.r || !u.r.auto || !(u.q > 0) || !u.g) return;
  const a = u.pos || [LOC[u.at].la, LOC[u.at].lo], d = bestDrop(s, u, ship, u.g, u.q, a, u.at);
  if (d) { u.dr = d; if (!rtGet(rkey(a, spPos(d)))) fetchRoute(a, spPos(d), ship); }
}
function afterPick(s, u, ship) { // po odbiorze: dalej do celu
  if (u.r) rtDrop(s, u, ship); else autoDr(s, u, ship);
  if (u.q > 0 && u.dr) { if (!goDrop(s, u, ship, 0)) u.wait = 'brak pieniędzy na kurs'; }
  else if (u.r) { u.wait = u.r.full ? 'czeka na pełny ładunek' : 'stoi — brak towaru w składzie'; routeNext(s, u, ship); }
  else addNews(s, `${uName(u, ship)}: nie udało się odebrać towaru w ${LOC[u.at].n}`);
}
function arrive(s, u, ship) {
  const lid = u.to, nm = uName(u, ship); let job = u.job;
  Object.assign(u, { st: 'idle', at: lid, to: null, pos: u.b, job: null });
  if (job === 'buy' && u.bg) { u.pk = { k: 'f', lid, id: u.fid }; u.wg = u.bg; u.want = u.bq || uCapG(u, ship, u.bg); job = 'pick'; }
  if (!u.dr && (u.fid || u.sid)) u.dr = { k: u.sid ? 'st' : 'f', lid, id: u.sid || u.fid };
  delete u.fid; delete u.sid; delete u.bg; delete u.bq;
  if (job === 'pick') { const r = doPick(s, u, ship); if (r === 'async') return; return afterPick(s, u, ship); }
  if (job === 'sell' && u.q) {
    const fid = u.dr && u.dr.id;
    if (fid && fid.startsWith('k:')) { (s.pend = s.pend || []).push({ t: 'kt', fid, lid, g: u.g, q: u.q }); addNews(s, `${nm}: dostarczono ${uq(u.q, u.g)} ${G[u.g].n} na kontrakt gracza`); u.g = null; u.q = 0; }
    else if (fid && fid.startsWith('o:')) { (s.pend = s.pend || []).push({ fid, lid, g: u.g, q: u.q }); addNews(s, `${nm}: dostarczono ${uq(u.q, u.g)} ${G[u.g].n} do zakładu gracza`); u.g = null; u.q = 0; }
    else {
      const f = firmById(lid, fid) || bestFirm(s, lid, u.g);
      if (f && !f.player) { const r = sellNPC(s, f, u.g, u.q); addNews(s, `${nm}: ${f.n} (${LOC[lid].n}) kupił ${uq(u.q, u.g)} ${G[u.g].n} za ${mL(r, lid)}`); u.g = null; u.q = 0; }
      else addNews(s, `${nm}: w ${LOC[lid].n} nikt nie kupuje: ${G[u.g].n}`);
    }
  } else if (job === 'unload' && u.q) {
    const L = s.L[lid], fit = L ? fl(putL(L, u.g, u.q, u.dr && u.dr.id, false, nm)) : 0;
    u.q = fl(u.q - fit);
    const Q = s.iq && ((u.r && u.r.iq && s.iq[u.r.iq]) || Object.values(s.iq).find(x => x.lid === lid && x.mid === (u.dr && u.dr.id) && x.g === u.g && uRq(u).some(t => t.iq === x.id))); if (Q && Q.lid === lid && fit > 0) { Q.done += fit; if (Q.m === 'fix' && Q.bt > 0) Q.bt = Math.max(0, Q.bt - fit); if (Q.m === 'tot' && Q.done >= Q.x - 1e-6) iqEnd(s, Q.id, u); }
    addNews(s, `${nm}: rozładowano ${uq(fit, u.g)} ${G[u.g].n} w ${LOC[lid].n}` + (u.q > 0 ? ` — brak miejsca na ${uq(u.q, u.g)}` : ''));
    if (u.q <= 0) { u.g = null; u.q = 0; }
  } else if (job === 'home') u.wait = 'w garażu — poza godzinami pracy';
  else if (!u.r && u.rNext === undefined) addNews(s, `${nm} dotarł do: ${LOC[lid].n}`);
  if (u.r || u.rNext !== undefined) routeNext(s, u, ship);
  else if (!ship && job !== 'home' && drvHome(s, u)) addNews(s, `🕐 ${nm}: koniec zmiany — kierowca wraca do bazy (nadgodziny +25%)`);
}
// ----- trasy na kontrakt: norma dzienna, co po normie, koniec kontraktu -----
const isCtDrop = (sp, g) => !!(sp && sp.k === 'f' && (S.ct || []).some(c => c.st === 'on' && c.g === g && sameFirm(sp, c)));
const rAuto = (sp, g, d) => sp && sp.k === 'f' && !String(sp.id).startsWith('o:') && !isCtDrop(sp, g) && d.auto !== false; // na kontrakt — nie „najlepszy odbiorca”
const CT_AFTER = [['best', 'Najlepszy odbiorca', 'wozi tam, gdzie najlepiej płacą; od nowej doby wraca do kontraktu'], ['wait', 'Czekaj na nową dobę', 'stoi w składzie, towar zbiera się na jutro'], ['mag', 'Do magazynu', 'nadwyżka do Twojego magazynu blisko kontraktu, jutro stamtąd na kontrakt']];
const sameFirm = (sp, c) => sp && sp.k === 'f' && sp.id === c.fid && sp.lid === c.lid;
function ctRt(s, u) { // aktywny kontrakt, na który jeździ trasa
  const r = u.r; if (!r || r.auto || !r.dr) return null;
  const c = (s.ct || []).find(c => c.st === 'on' && c.g === r.g && sameFirm(r.dr, c));
  if (c && r.ctId !== c.id) r.ctId = c.id;
  return c || null;
}
function ctRemain(s, c, u) { // ile jeszcze dziś, bez tego, co już wiozą (albo jadą odebrać) inne pojazdy
  let x = ctLeft(c);
  for (const v of [...s.veh, ...s.ships]) { if (v === u || v.st === 'idle') continue;
    if (v.q > 0 && v.g === c.g && sameFirm(v.dr, c)) x -= v.q; else if (v.job === 'pick' && v.wg === c.g && sameFirm(v.dr, c)) x -= v.want || 0; }
  return Math.max(0, x);
}
const ctNextDay = (s, c) => c.t0 + (cDay(s, c) + 1) * DAY;
function ctMag(s, u, ship, c, g) { // Twój magazyn z miejscem najbliżej kontraktu
  const ok = okLoc(u, ship), f = c.kind === 'p' ? { la: c.la, lo: c.lo } : firmById(c.lid, c.fid), p = f ? [f.la, f.lo] : [LOC[c.lid].la, LOC[c.lid].lo]; let best = null, bd = Infinity;
  for (const lid in s.L) { if (!ok(LOC[lid])) continue;
    for (const st of stores(s.L[lid])) { if (st.k !== 'm' || stFreeOf(st) < G[g].w * .05) continue;
      const [la, lo] = ship ? [LOC[lid].la, LOC[lid].lo] : stPos(lid, st), d = kmLL(p[0], p[1], la, lo); if (d < bd) { bd = d; best = { k: 'st', lid, id: st.id, la, lo, g, n: `${st.n} (${LOC[lid].n})` }; } } }
  return best && bd < 150 ? best : null;
}
function ctFree(s, c) { // kontrakt się skończył — trasy jadą dalej do najlepszego odbiorcy
  for (const gr of s.vg || []) for (const x of gr.sch) if (x.r && !x.r.auto && x.r.g === c.g && sameFirm(x.r.dr, c)) x.r.auto = true;
  for (const v of [...s.veh, ...s.ships]) { const r = v.r; if (!r || r.auto || r.g !== c.g || !sameFirm(r.dr, c)) continue;
    r.auto = true; delete r.ctId; delete r.mag; addNews(s, `📄 Kontrakt ${c.fn} zakończony — ${uName(v, !v.k)} jeździ teraz do najlepszego odbiorcy`); }
}
function rtDrop(s, u, ship) { // przed jazdą z ładunkiem: kontrakt, a po normie wg ustawienia
  const r = u.r; if (!r) return;
  if (r.auto) return autoDr(s, u, ship);
  const c = ctRt(s, u); u.dr = r.dr; if (!c || !(u.q > 0) || ctRemain(s, c, u) > 1e-6) return;
  const a = u.pos || [LOC[u.at].la, LOC[u.at].lo];
  if (r.after === 'mag') { const m = ctMag(s, u, ship, c, u.g), need = c.per * Math.max(1, c.days - cDay(s, c) - 1); // zapas najwyżej na pozostałe doby kontraktu
    if (m && !(m.lid === u.at && near(a, spPos(m))) && invOf(s.L[m.lid], u.g) < need) { u.dr = m; r.mag = m; return; } }
  const d = bestDrop(s, u, ship, u.g, u.q, a, u.at); if (d) { u.dr = d; if (!rtGet(rkey(a, spPos(d)))) fetchRoute(a, spPos(d), ship); }
}
// ----- przywóz do magazynu: „razem X” (potem koniec) albo „utrzymuj zapas X” -----
function iqInFl(s, id, u) { let q = 0; for (const v of [...s.veh, ...s.ships]) { if (v === u || !v.r || v.r.iq !== id) continue; if (v.q > 0 && v.g) q += v.q; else if ((v.st !== 'idle' && v.job === 'pick') || v.pend) q += v.want || 0; } return q; }
function iqRem(s, Q, u) { const inf = iqInFl(s, Q.id, u); if (Q.m === 'tot') return Q.x - Q.done - inf;
  const st = stById(s.L[Q.lid], Q.mid); if (!st) return 0; return Math.min(Q.x - (st.inv[Q.g] || 0), stFreeOf(st) / G[Q.g].w) - inf; }
function iqEnd(s, id, skip) { const Q = (s.iq || {})[id]; if (!Q) return; delete s.iq[id];
  addNews(s, `📥 Przywóz zakończony: ${uq(Q.done, Q.g)} ${G[Q.g].n} do: ${Q.n || 'magazyn'} — pojazdy robią kolejne zlecenia albo wracają do garażu`);
  rqKill(s, t => t.iq === id, skip);
}
// ----- kilka zleceń na pojazd (u.rq) i na okno grupy (x.rq): robi po kolei, w kółko, pomija te, które teraz nie potrzebują dowozu -----
const rqArr = x => Array.isArray(x) ? x : x ? [x] : [];
const uRq = u => u.rq && u.rq.length ? u.rq : u.r ? [u.r] : [];
const slotRq = x => x ? (x.rq && x.rq.length ? x.rq : x.r ? [x.r] : []) : [];
function rqSet(u, a) { a = rqArr(a); delete u.rq; delete u.rqi; if (!a.length) { delete u.r; return; } u.r = a[0]; if (a.length > 1) { u.rq = a; u.rqi = -1; } }
function slotSet(x, a) { a = rqArr(a); delete x.rq; x.r = a[0] || null; if (a.length > 1) x.rq = a; }
function rqKill(s, pred, skip) { // zlecenia skończone (przywóz razem, odebrany import) — znikają z kolejek; pojazd dokończy bieżący kurs
  for (const gr of s.vg || []) for (const x of gr.sch) if (slotRq(x).some(pred)) slotSet(x, slotRq(x).filter(t => !pred(t)));
  for (const v of [...s.veh, ...s.ships]) { if (v.rNext) { const a = rqArr(v.rNext).filter(t => !pred(t)); v.rNext = a.length ? a : null; }
    const q = uRq(v); if (!q.some(pred)) continue; const a = q.filter(t => !pred(t));
    if (v.rNext === undefined) v.rNext = a.length ? a : null;
    if (v !== skip && v.st === 'idle' && !v.pend && !(v.q > 0)) routeNext(s, v, !v.k); }
}
const stockAt = (s, lid, g, skip) => { const L = s.L[lid]; if (!L) return 0; let q = 0; // zapas w miejscowości: magazyny, plac, składy zakładów, które tego używają, dowóz wewnętrzny (bez składu, z którego się wozi)
  for (const st of stores(L)) { if (st.id === skip) continue; if (st.k === 'b') { const d = B[st.o.t]; if (!d || !d.in || !d.in[g]) continue; } q += st.inv[g] || 0; }
  return q + (L.tr || []).reduce((a, x) => a + (x.g === g ? x.q : 0), 0); };
const rqSkip = (r, lid) => r && r.pk && r.pk.k === 'st' && r.pk.lid === lid ? r.pk.id : null;
function iqDecide(s, Q, u, ship, r, want) { // przywóz z ilością: jechać teraz i ile wziąć (zapas liczony w całej miejscowości — zakłady i tak biorą z magazynu)
  const st = stById(s.L[Q.lid], Q.mid), w = G[Q.g].w, have = Q.m === 'tot' ? 0 : stockAt(s, Q.lid, Q.g, rqSkip(r, Q.lid)), inf = iqInFl(s, Q.id, u), free = st ? stFreeOf(st) / w : 0;
  if (Q.m === 'tot') { const rem = Q.x - Q.done - inf; return rem <= 1e-6 ? { go: false, wait: `📥 reszta (${uq(Math.max(0, Q.x - Q.done), Q.g)}) już w drodze — czeka na koniec przywozu` } : { go: true, want: Math.min(want, rem) }; }
  if (Q.m === 'fix') { // stała ilość: gdy w magazynie mniej niż połowa — dowozi całą ustawioną ilość
    if (!(Q.bt > 1e-6)) { if (have + inf >= Q.x / 2 - 1e-9) return { go: false, wait: `📥 w ${LOC[Q.lid].n} jest ${uq(have, Q.g)} — dowiezie ${uq(Q.x, Q.g)}, gdy spadnie poniżej ${uq(Q.x / 2, Q.g)}` };
      Q.bt = Math.min(Q.x, Math.max(0, free)); if (!(Q.bt > 1e-6)) return { go: false, wait: '📥 brak miejsca w magazynie' }; }
    const rem = Q.bt - inf; return rem <= 1e-6 ? { go: false, wait: `📥 dowóz ${uq(Q.x, Q.g)} już w drodze` } : { go: true, want: Math.min(want, rem) }; }
  const nh = needH(Q.lid, Q.g);
  if (Q.m === 'need') { // pod zapotrzebowanie: liczy, ile zostanie w chwili dowozu, i wiezie tyle, żeby po dowozie był zapas na X h (nie mniej niż na kurs w obie strony)
    if (!(nh > 1e-9)) return { go: false, wait: `📥 zakłady w ${LOC[Q.lid].n} teraz nie biorą: ${G[Q.g].n.toLowerCase()}` };
    const T1 = tripH(u, r), Xe = nh * needHrs(Q, r), arr = Math.max(0, have + inf - nh * T1);
    if (arr >= Xe * .5) return { go: false, wait: `📥 zapas wystarczy: w ${LOC[Q.lid].n} ${uq(have, Q.g)}, starczy na ${durTxt(have / nh * 36e5)} — pojedzie, gdy przy dowozie zostałoby mniej niż pół zapasu` };
    const amt = Math.min(Xe - arr, free + nh * T1 - inf); return amt < qMin(Q.g) ? { go: false, wait: '📥 brak miejsca w magazynie' } : { go: true, want: Math.min(want, amt) }; }
  const X = Q.x; // utrzymuj zapas
  if (!(X > 1e-9)) return { go: false, wait: '📥 zapas 0' };
  let rem = Math.min(X - have, free) - inf;
  if (nh > 1e-9 && r.dr && r.pk) { // doliczy to, co zakłady zużyją, zanim pojazd wróci
    const a = u.pos || [LOC[u.at].la, LOC[u.at].lo], b = spPos(r.pk), c = spPos(r.dr), hT = (kmLL(a[0], a[1], b[0], b[1]) + kmLL(b[0], b[1], c[0], c[1])) * 1.3 / 60 + .5; rem += Math.min(nh * hT, X * .5); }
  if (rem <= 1e-6 || rem < Math.min(want, X) * .25) return { go: false, wait: `📥 jest zapas — ${iqTxt(r)}; dowiezie, gdy spadnie` };
  return { go: true, want: Math.min(want, rem) };
}
function tripH(u, r) { // godziny od pojazdu przez odbiór do celu (z załadunkiem)
  if (!r || !r.pk || !r.dr) return 1; const a = u.pos || [LOC[u.at].la, LOC[u.at].lo], b = spPos(r.pk), c = spPos(r.dr); return (kmLL(a[0], a[1], b[0], b[1]) + kmLL(b[0], b[1], c[0], c[1])) * 1.3 / 60 + .5; }
const rtH = r => { if (!r || !r.pk || !r.dr) return 1; const b = spPos(r.pk), c = spPos(r.dr); return kmLL(b[0], b[1], c[0], c[1]) * 1.3 / 60 + .3; }; // jedna strona
const needHrs = (Q, r) => Math.max(Q.x, rtH(r) * 2 + 1); // zapas na X h, ale nie mniej niż na kurs w obie strony
function rqNeed(s, u, ship, t) { // czy to zlecenie teraz potrzebuje kursu
  if (!t || !t.pk || !G[t.g]) return false;
  if (t.pk.k === 'imp') return (s.imp || []).some(y => y.id === t.pk.id && y.st === 'term' && y.left > 1e-6);
  const want = Math.min(t.iq ? Infinity : t.want || Infinity, uCapG(u, ship, t.g)); if (want < qMin(t.g)) return false;
  if (t.iq) { const Q = (s.iq || {})[t.iq]; if (Q && !iqDecide(s, Q, u, ship, t, want).go) return false; }
  if (t.pk.k === 'st') { const L = s.L[t.pk.lid], one = pkOnly(t, t.pk), have = !L ? 0 : one ? stQ(L, t.pk.id, t.g) : invOf(L, t.g); return t.full ? have >= want - 1e-6 : have * G[t.g].w >= .01; }
  return true;
}
function rqUrg(s, t, u) { // jak pilne jest zlecenie: 0 — przy dowozie nic nie zostanie, 1 — pełny zapas (mniej = pilniej); liczy zużycie zakładów w czasie dojazdu
  if (t.pk && t.pk.k === 'imp') return .3; // import w terminalu — odebrać przed opłatą za składowanie
  const Q = t.iq && s.iq && s.iq[t.iq];
  if (Q && Q.m !== 'tot') { const nh = needH(Q.lid, Q.g), T1 = u ? tripH(u, t) : rtH(t), have = Math.max(0, stockAt(s, Q.lid, Q.g, rqSkip(t, Q.lid)) + iqInFl(s, Q.id, u) - nh * T1),
      X = Q.m === 'need' ? nh * needHrs(Q, t) : Q.m === 'fix' ? Q.x / 2 : Q.x; return X > 1e-9 ? clamp(have / X, 0, 2) : 1; }
  if (Q) return .5;
  if (t.pk && t.pk.k === 'st' && t.dr && t.dr.k !== 'st') { const L = s.L[t.pk.lid], st = L && stById(L, t.pk.id); return st && st.cap ? clamp(1 - invW(st.inv) / st.cap, 0, 1) : .6; } // wywóz: pełniejszy skład — pilniej
  return .7;
}
function rqPick(s, u, ship) { // spośród zleceń, które teraz potrzebują kursu, bierze najpilniejsze (przy podobnej pilności — po kolei)
  const a = u.rq, n = a.length; let best = -1, bu = Infinity;
  for (let k = 1; k <= n; k++) { const i = ((u.rqi ?? -1) + k + n) % n; if (!rqNeed(s, u, ship, a[i])) continue; const ug = rqUrg(s, a[i], u); if (ug < bu - .05) { bu = ug; best = i; } }
  if (best < 0) return false; u.rqi = best; u.r = a[best]; return true;
}
const iqTxt = r => { const Q = r && r.iq && S.iq && S.iq[r.iq]; if (!Q) return ''; if (Q.m === 'tot') return `przywiezione ${uq(Q.done, Q.g)} z ${uq(Q.x, Q.g)}`;
  const nh = needH(Q.lid, Q.g), have = stockAt(S, Q.lid, Q.g, rqSkip(r, Q.lid)), nt = nh > 1e-9 ? ` · zakłady biorą ~${uq(nh, Q.g)}/h` : '', wh = `w ${LOC[Q.lid].n}`;
  if (Q.m === 'fix') return `stała ilość ${uq(Q.x, Q.g)} — ${wh} ${uq(have, Q.g)}${Q.bt > 1e-6 ? ` · dowóz w toku (zostało ${uq(Q.bt, Q.g)})` : ` · dowiezie poniżej ${uq(Q.x / 2, Q.g)}`}${nt}`;
  if (Q.m === 'need') { const hh = needHrs(Q, r); return `pod zapotrzebowanie: zapas na ${fmt(Q.x)} h${hh > Q.x + .01 ? ` (kurs w obie strony ~${Math.round(rtH(r) * 2)} h, więc na ${Math.round(hh)} h)` : ''} = ${uq(nh * hh, Q.g)} — ${wh} ${uq(have, Q.g)}${nh > 1e-9 ? `, starczy na ${durTxt(have / nh * 36e5)}` : ''}${nt}`; }
  return `zapas ${wh} ${uq(have, Q.g)} / ${uq(Q.x, Q.g)}${nt}`; };
// trasa w obrębie jednej miejscowości do swojego składu: bierze tylko z wybranego składu (nie z magazynu docelowego)
const pkOnly = (r, pk) => !!(r && r.dr && r.dr.k === 'st' && pk && pk.k === 'st' && r.dr.lid === pk.lid);
const stQ = (L, id, g) => { const st = stById(L, id); return st ? st.inv[g] || 0 : 0; };
function takeSt(L, id, g, q, why) { const st = stById(L, id); if (!st) return 0; const t = Math.min(st.inv[g] || 0, q); st.inv[g] = (st.inv[g] || 0) - t; if (st.inv[g] < 1e-9) delete st.inv[g]; if (why) mLog(st.o, g, t, 'out', why); return t; }
function routeNext(s, u, ship) { // trasa w kółko: odbiór → dostawa → odbiór …
  if (u.rNext !== undefined && !(u.q > 0) && u.st === 'idle' && !u.pend) { const a = rqArr(u.rNext); delete u.rNext; rqSet(u, a); if (!u.r) return goHome(s, u); } // grupa / koniec zlecenia: nowe zlecenia
  let r = u.r; if (!r || !r.pk || !G[r.g]) { const a = uRq(u).filter(t => t !== r && t.pk && G[t.g]); rqSet(u, a); if (!u.r) return; r = u.r; }
  if (r.pk.k === 'imp' && !(s.imp || []).some(y => y.id === r.pk.id && y.left > 1e-6)) { imEnd(s, r.pk.id, u); if (u.rNext === undefined) u.rNext = null; if (u.st === 'idle' && !(u.q > 0) && !u.pend) return routeNext(s, u, ship); return; } // import już odebrany
  if (!ship && !drvOn(s, u)) { if (drvHome(s, u)) return; u.wait = drvWait(s, u); return; } // pojazd jeździ tylko z kierowcą na zmianie; po zmianie wraca do bazy
  if (u.st !== 'idle' || (u.pend)) return;
  if (u.rq && u.rq.length > 1 && !(u.q > 0)) { // kilka zleceń: następne po kolei, które teraz potrzebuje kursu
    if (!rqPick(s, u, ship)) { u.wait = `📋 ${u.rq.length} ${pl(u.rq.length, 'zlecenie', 'zlecenia', 'zleceń')} — teraz żadne nie potrzebuje kursu (zapas albo brak towaru)`; const L = s.L[u.home], gp = L && plots(L).find(x => x.g);
      if (u.at !== u.home || (gp && !near(u.pos || [LOC[u.at].la, LOC[u.at].lo], [gp.la, gp.lo]))) { const wt = u.wait; goHome(s, u); if (u.st === 'idle') u.wait = wt; } return; }
    r = u.r; }
  let want = fl(Math.min(r.iq ? Infinity : r.want || Infinity, uCapG(u, ship, r.g))), pk = r.pk, full = r.full; // przywóz z ilością: ile wziąć liczy zlecenie
  u.dr = r.dr;
  if (!(u.q > 0) && noCarry(u, ship, r.g)) { u.wait = `🚫 ${noCarry(u, ship, r.g)} — zmień pojazd w tej trasie`; return; }
  if (u.q > 0 && u.g) { rtDrop(s, u, ship); if (!goDrop(s, u, ship, 0)) u.wait = 'brak pieniędzy na kurs'; return; }
  if (r.iq) { const Q = (s.iq || {})[r.iq];
    if (Q) { const dc = iqDecide(s, Q, u, ship, r, want); if (!dc.go) { u.wait = dc.wait; return; } want = fl(dc.want); } }
  const c = ctRt(s, u);
  if (c) { // trasa na kontrakt: wozi dokładnie normę; po normie wg ustawienia
    const rem = ctRemain(s, c, u);
    if (rem > 1e-6) { want = fl(Math.min(want, rem)); const m = r.after === 'mag' && r.mag; if (m && s.L[m.lid] && invOf(s.L[m.lid], r.g) * G[r.g].w >= .01) { pk = m; full = false; } } // najpierw zapas z magazynu przy kontrakcie
    else if (r.after === 'wait' || (r.after === 'mag' && (() => { const m = ctMag(s, u, ship, c, r.g); return m && m.lid === r.pk.lid; })())) { // magazyn przy odbiorze — towar i tak zbiera się na miejscu
      u.wait = `✓ norma kontraktu wykonana — ${r.after === 'mag' ? 'towar zbiera się w składzie na jutro' : 'czeka na nową dobę'} (za ${durTxt(ctNextDay(s, c) - s.clock)})`; return; }
  }
  want = qI(r.g, want); if (want < qMin(r.g)) { u.wait = `czeka — do wzięcia mniej niż 1 ${G[r.g].u}`; return; } // tylko całe sztuki
  if (pk.k === 'st' && u.at === pk.lid && (ship || near(u.pos, spPos(pk)))) { // stoi przy swoim składzie
    const L = s.L[pk.lid], one = pkOnly(r, pk), have = one ? stQ(L, pk.id, r.g) : invOf(L, r.g), q = qI(r.g, fl(Math.min(want, have))); // cały towar w tej miejscowości (skład wybrany + składy zakładów — przy „Pod zbyt” towar zostaje w zakładzie)
    // pełny ładunek: czeka, aż w składach będzie cała ustawiona ilość; inaczej bierze tyle, ile jest (pusto — stoi)
    if (full ? have < want - 1e-6 : q * G[r.g].w < .01 || q < qMin(r.g)) { const w = G[r.g].w, room = stoRoom(L, r.g);
      u.wait = full ? (want * w > room + 1e-6 ? `czeka na pełny ładunek — w składach zmieści się tylko ${qty(room)} t z ${qty(want * w)} t` : `czeka na pełny ładunek: ${qty(have * w)} z ${qty(want * w)} t`) : 'stoi — brak towaru w składzie'; return; }
    u.g = r.g; u.q = fl(one ? takeSt(L, pk.id, r.g, q, uName(u, ship)) : takeL(L, r.g, q, pk.id, uName(u, ship))); rtDrop(s, u, ship);
    if (!goDrop(s, u, ship, u.q * G[r.g].w)) { putL(L, r.g, u.q, pk.id, false, uName(u, ship) + ' (zwrot — brak pieniędzy)'); u.g = null; u.q = 0; u.wait = 'brak pieniędzy na kurs'; }
    return;
  }
  if (!goPick(s, u, ship, pk, r.dr, r.g, want)) u.wait = 'brak pieniędzy na kurs';
}
function uPos(u, t = gNow()) { // pozycja pojazdu na mapie [la, lo]
  if (u.st === 'idle' || !u.a) return u.pos || [LOC[u.at].la, LOC[u.at].lo];
  if (t <= u.tD) return u.a; if (t >= u.tA) return u.b;
  const r = rtGet(u.rk), f = (t - u.tD) / Math.max(1, u.tA - u.tD);
  if (!r) return [u.a[0] + (u.b[0] - u.a[0]) * f, u.a[1] + (u.b[1] - u.a[1]) * f];
  let i = 1; while (i < r.cf.length - 1 && r.cf[i] < f) i++;
  const f0 = r.cf[i - 1], f1 = r.cf[i], k = f1 > f0 ? clamp((f - f0) / (f1 - f0), 0, 1) : 0, p0 = r.geo[i - 1], p1 = r.geo[i];
  return [p0[1] + (p1[1] - p0[1]) * k, p0[0] + (p1[0] - p0[0]) * k];
}
const durTxt = ms => { const m = Math.max(0, Math.round(ms / 6e4)); return m >= 1440 ? `${Math.floor(m / 1440)} d ${Math.floor(m % 1440 / 60)} h` : m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : m > 0 || ms <= 0 ? `${m} min` : `${Math.max(1, Math.round(ms / 1e3))} s`; };
function addNews(s, t) { s.news.unshift({ h: s.hour, c: s.clock, t }); s.news.length = Math.min(s.news.length, 40); }
function tstr(h) { const t = new Date((S && S.clock) || gNow()), d = Math.floor(h / 24) + 1; return `Dzień ${d}, ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`; }

// ===== FINANSE: przychody i koszty wg kategorii (okno 24 h gry) =====
const FIN = { imp: 'Import: fracht, cło, terminal', wewn: 'Przewóz między działkami (wózek zakładu)', biuro: 'Biura w państwach (czynsz, otwarcie)', plac: 'Płace kierowców', placz: 'Płace pracowników zakładów (etat)', placa: 'Agencja pracy w zakładach', sprz: 'Sprzedaż towaru', zak: 'Zakup towaru', prod: 'Produkcja (płatna raz na dobę)', zakl: 'Utrzymanie zakładów (raz na dobę)', dz: 'Działki i magazyny',
  gar: 'Garaże (raz na dobę)', port: 'Porty', poj: 'Przeglądy pojazdów (co 15 000 km)', trans: 'Paliwo, kierowcy, cło', kary: 'Kary z kontraktów', kred: 'Odsetki i kary kredytów', dot: 'Dotacje' };
function fin(s, k, v) { if (v) { const c = s.fc || (s.fc = {}); c[k] = (c[k] || 0) + v; } }
// ----- opłacalność: średnie ceny towarów i koszty zakładów (ważone, starsze dane tracą połowę wagi co dobę) -----
const PX_F = ['bv', 'bq', 'sv', 'sq', 'tv', 'tq'];
function pxAdd(s, g, k, usd, q) { // k: b — kupno (z importem: fracht i cło), s — sprzedaż (netto), t — transport (koszt; ilość = przewiezione z ładunkiem)
  if (!G[g] || !(usd > 0 || q > 0)) return; const P = s.px || (s.px = {}), o = P[g] || (P[g] = { t: s.clock }), w = Math.pow(.5, Math.max(0, s.clock - (o.t || s.clock)) / 864e5);
  if (w < 1) for (const f of PX_F) if (o[f]) o[f] *= w; o.t = s.clock; o[k + 'v'] = (o[k + 'v'] || 0) + (usd || 0); o[k + 'q'] = (o[k + 'q'] || 0) + (q || 0); if (k !== 't') o[k + 'T'] = s.clock; }
function ekAdd(s, b, c, outs, h) { // koszty zakładu (płace, agencja, utrzymanie, działka) i co wyprodukował; h — godziny
  const e = b.ek || (b.ek = { c: 0, o: {}, h: 0, t: s.clock }), w = Math.pow(.5, Math.max(0, s.clock - e.t) / 864e5);
  if (w < 1) { e.c *= w; e.h *= w; for (const x in e.o) e.o[x] *= w; } e.t = s.clock; if (c) e.c += c; if (h) e.h += h; if (outs) for (const g in outs) e.o[g] = (e.o[g] || 0) + outs[g]; }
function fq(s, i, g, q) { if (q > 0 && G[g]) { const c = s.fc || (s.fc = {}), m = c.q || (c.q = {}), a = m[g] || (m[g] = [0, 0, 0, 0]); a[i] += q; } } // 0 wyprodukowane, 1 zużyte, 2 sprzedane, 3 kupione
function finSum(s) { // średnio na godzinę: ostatnie (do) 24 pełne godziny + zaczęta godzina — liczy się od razu
  const fh = s.fh || [], fr = s.hT && s.clock ? clamp(1 - (s.hT - s.clock) / HOUR, 0, 1) : 0, H = fh.length + fr, r = {}, q = {};
  if (H <= 0) return { H: 0, r, q, op: 0 };
  const D = Math.max(H, 1 / 60);
  for (const h of [...fh, s.fc || {}]) { for (const k in FIN) r[k] = (r[k] || 0) + (h[k] || 0) / D; for (const g in h.q || {}) { const a = q[g] || (q[g] = [0, 0, 0, 0]); h.q[g].forEach((v, i) => a[i] += v / D); } }
  return { H, r, q, op: Object.values(r).reduce((a, b) => a + b, 0) };
}
// ===== BANK: kredyty, ocena kredytowa, komornik =====
const LOAN = {
  obr: { n: 'Obrotowy', g: 'obrotowego', d: 'na 7 dni gry, cała kwota z odsetkami do oddania na koniec — na ratowanie gotówki', days: 7, k: .35 },
  rat: { n: 'Ratalny', g: 'ratalnego', d: 'na 30 dni gry, rata schodzi raz na dobę razem z rozliczeniem dnia', days: 30, k: 1 },
  inw: { n: 'Inwestycyjny', g: 'inwestycyjnego', d: 'na 30 dni gry, rata raz na dobę; tańszy, bo pod zastaw zakładów i działek (do 50% ich wartości)', days: 30, k: .6 },
  kryz: { n: 'Kryzysowy', g: 'kryzysowego', d: 'pomoc państwa w kryzysie: 30 dni gry, rata raz na dobę, prawie bez odsetek', days: 30, k: .1, hid: 1 },
};
const BASE_R = [.06, .10, .16]; // koszt kredytu na 30 dni gry: kraje bogate / średnie / biedne
const CRF = { A: { lim: .8, r: .7 }, B: { lim: .6, r: .85 }, C: { lim: .4, r: 1 }, D: { lim: .2, r: 1.3 }, E: { lim: 0, r: 1.6 } };
const crGrade = s => { const v = s.cr ?? 60; return v >= 85 ? 'A' : v >= 70 ? 'B' : v >= 50 ? 'C' : v >= 30 ? 'D' : 'E'; };
const debt = s => (s.loans || []).reduce((a, l) => a + l.left, 0);
const assetsVal = s => Object.entries(s.L).reduce((a, [lid, L]) => a + plots(L).reduce((x, p) => x + pVal(lid, p), 0) + L.bld.reduce((x, b) => x + bldValue(b), 0), 0);
function loanMax(s, k) { // ile jeszcze można pożyczyć danym kredytem ($)
  if (crGrade(s) === 'E') return 0;
  if (k === 'inw') return Math.max(0, assetsVal(s) * .5 - (s.loans || []).filter(l => l.k === 'inw').reduce((a, l) => a + l.left, 0));
  const d = debt(s); return Math.max(0, (worth(s) + d) * CRF[crGrade(s)].lim - d);
}
const loanR = (s, k, cc) => BASE_R[tierOf(cc)] * LOAN[k].k * CRF[crGrade(s)].r;
const myCCs = s => [...new Set([LOC[s.hl] && LOC[s.hl].cc, ...Object.keys(s.L).map(l => LOC[l] && LOC[l].cc)])].filter(Boolean);
const ccLid = (s, cc) => Object.keys(s.L).find(l => LOC[l] && LOC[l].cc === cc) || (LOC[s.hl] && LOC[s.hl].cc === cc ? s.hl : null);
function loanTake(s, k, cc, amt) {
  const lid = ccLid(s, cc); if (!lid || !LOAN[k] || !(amt > 0) || amt > loanMax(s, k) + 1) return false;
  const r = loanR(s, k, cc), tot = amt * (1 + r);
  (s.loans = s.loans || []).push({ id: s.nid++, k, cc, lid, amt, tot, left: tot, r, t0: s.clock, days: LOAN[k].days, miss: 0, pen: 0 });
  earnC(s, curOf(lid), amt); addNews(s, `🏦 Kredyt ${LOAN[k].n.toLowerCase()}: ${mL(amt, lid)}, do oddania ${mL(tot, lid)}`); return true;
}
const loanPayoff = (s, l) => Math.max(0, l.left - (l.tot - l.amt) * Math.max(0, 1 - (s.clock - l.t0) / (l.days * DAY))); // wcześniej: bez odsetek za niewykorzystany czas
const loanDue = (s, l) => l.k === 'obr' ? (s.clock >= l.t0 + l.days * DAY - 1e3 ? l.left : 0) : Math.min(l.left + (l.ahead || 0), l.tot / l.days + (l.pen || 0));
const pl = (n, a, b, c) => n === 1 ? a : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? b : c;
const lAheadN = l => l.k === 'obr' ? 0 : Math.floor(((l.ahead || 0) + .01) / (l.tot / l.days)); // ile kolejnych rat opłaconych z góry
const nextDayMs = s => (24 - ((s.hour || 0) % 24)) * 3600e3;                                    // do najbliższego rozliczenia dnia
function loanClose(s, l) { // spłata całości przed terminem (bez odsetek za niewykorzystany czas)
  const p = loanPayoff(s, l), c = curOf(l.lid); if (!canC(s, c, p)) return false;
  payC(s, c, p); fin(s, 'kred', -Math.max(0, p - l.amt * l.left / l.tot)); s.loans = s.loans.filter(x => x !== l); s.cr = Math.min(100, (s.cr ?? 60) + 3);
  addNews(s, `🏦 Kredyt spłacony przed terminem: ${mL(p, l.lid)}`); return true;
}
function loanPart(s, l, v) { // wpłata dowolnej kwoty: najpierw kary, reszta opłaca kolejne raty z góry
  const c = curOf(l.lid), po = loanPayoff(s, l);
  v = Math.min(v, l.left, wal(s, c) / rate(c)); if (!(v > .5)) return false;
  if (v >= po - .5) return loanClose(s, l);
  payC(s, c, v); fin(s, 'kred', -v * l.r / (1 + l.r));
  const pc = Math.min(v, l.pen || 0); l.pen = (l.pen || 0) - pc; l.left -= v;
  if (l.k !== 'obr') l.ahead = (l.ahead || 0) + v - pc;
  if (l.miss && v - pc >= l.tot / l.days - .01) { l.miss = 0; s.cr = Math.min(100, (s.cr ?? 60) + 2); }
  const n = lAheadN(l);
  addNews(s, `🏦 Wpłata na kredyt ${LOAN[l.k].n.toLowerCase()}: ${mL(v, l.lid)}${l.k === 'obr' ? ` — zostało ${mL(l.left, l.lid)}` : n ? ` — opłacone z góry ${n} ${pl(n, 'rata', 'raty', 'rat')}, następna płatna za ${durTxt(nextDayMs(s) + n * DAY)}` : ` — najbliższa rata mniejsza`}`);
  return true;
}
function loanDaily(s) { // rozliczenie dnia: raty; 3 niezapłacone → komornik
  for (const l of [...(s.loans || [])]) {
    let due = loanDue(s, l);
    if (due > .01 && l.k !== 'obr' && (l.ahead || 0) > .01) { // rata z nadpłaty
      const use = Math.min(l.ahead, due); l.ahead -= use; due -= use;
      if (due <= .01) { l.pen = 0; l.miss = 0; s.cr = Math.min(100, (s.cr ?? 60) + 1); const n = lAheadN(l);
        addNews(s, `🏦 Rata kredytu ${LOAN[l.k].g} opłacona z nadpłaty${n ? ` — opłacone jeszcze ${n} ${pl(n, 'rata', 'raty', 'rat')}` : ' — od następnej doby raty normalnie'}`); }
    }
    if (due > .01) {
      const c = curOf(l.lid);
      if (canC(s, c, due)) { payC(s, c, due); l.left -= due; l.pen = 0; l.miss = 0; s.cr = Math.min(100, (s.cr ?? 60) + 1); fin(s, 'kred', -due * l.r / (1 + l.r)); }
      else {
        const p = due * .1; l.left += p; l.pen = (l.pen || 0) + p; l.miss = (l.miss || 0) + 1; s.cr = Math.max(0, (s.cr ?? 60) - 10);
        addNews(s, `🏦 Nie zapłacono raty kredytu: ${mL(due, l.lid)} — za mało ${c}. Kara ${mL(p, l.lid)}. Zaległe raty: ${l.miss}/3${l.miss >= 3 ? ' — sprawa trafia do komornika' : ''}`);
        if (l.miss >= 3) seize(s, l);
      }
    }
    if (l.left <= .5 && !((l.ahead || 0) > .5)) { s.loans = s.loans.filter(x => x !== l); s.cr = Math.min(100, (s.cr ?? 60) + 5); addNews(s, `🏦 Kredyt ${LOAN[l.k].n.toLowerCase()} spłacony. Ocena kredytowa: ${crGrade(s)}`); }
  }
}
const plotSeizeVal = (lid, L, p) => pVal(lid, p) + L.bld.filter(b => b.p === p.id).reduce((a, b) => a + cumCost(b.t, b.l) * .4, 0);
function aucPost(col, doc) { if (DB && USER && S && doc) DB.collection(col).add(doc).catch(() => {}); }
function seize(s, l) { // komornik: najpierw towar, potem pojazdy, na końcu działki z zabudową; przejęte idzie na licytację dla innych graczy
  let need = l.left; const took = [], me = USER && USER.uid;
  for (const lid in s.L) for (const st of stores(s.L[lid])) for (const g of Object.keys(st.inv)) {
    if (need <= 0) break; const q = st.inv[g]; if (!(q > 1e-6) || !G[g]) continue;
    const pu = Math.max(1e-6, lBase(s, lid, g) * .7), tq = fl(Math.min(q, need / pu)); if (tq <= 0) continue;
    st.inv[g] -= tq; if (st.inv[g] < 1e-9) delete st.inv[g]; need -= tq * pu; took.push(`${uq(tq, g)} ${G[g].n.toLowerCase()}`);
    const [la, lo] = stPos(lid, st);
    if (me) aucPost('offers', { uid: 'komornik', src: me, name: `Komornik (${clean(s.name)})`, lid, la, lo, g, price: pu, left: tq, ts: Date.now() });
  }
  for (const u of [...s.veh].sort((a, b) => (a.st === 'idle' ? 0 : 1) - (b.st === 'idle' ? 0 : 1))) {
    if (need <= 0) break; if (u.pend) continue;
    const v = vSellP(u), [la, lo] = uHere(u); s.veh = s.veh.filter(x => x !== u); need -= v; took.push(uName(u, false));
    if (me) aucPost('licytacje', { k: 'veh', uid: me, from: clean(s.name), name: `${VEH[u.k].n}${vLv(u) > 1 ? `, ulepszenia poz. ${vLv(u)}` : ''}, przebieg ${Math.round(u.odo || 0).toLocaleString('pl-PL')} km`,
      lid: u.at, la, lo, p0: v, tg: s.clock, d: { k: u.k, lv: vLv(u), odo: u.odo || 0, svc: u.svc || 0 }, ts: Date.now() });
  }
  const ps = Object.entries(s.L).flatMap(([lid, L]) => plots(L).map(p => ({ lid, L, p, v: plotSeizeVal(lid, L, p) }))).sort((a, b) => a.v - b.v);
  for (const { lid, L, p, v } of ps) {
    if (need <= 0) break;
    const bs = L.bld.filter(b => b.p === p.id);
    L.bld = L.bld.filter(b => b.p !== p.id); L.P = plots(L).filter(x => x !== p); syncGar(L); need -= v;
    took.push(`${pName(p).toLowerCase()} w ${LOC[lid].n}${bs.length ? ` (${bs.map(b => B[b.t].n).join(', ')})` : ''}`);
    if (me) aucPost('licytacje', { k: 'plot', uid: me, from: clean(s.name), lid, la: p.la, lo: p.lo, p0: v, tg: s.clock, ts: Date.now(),
      name: `${PSZ[p.sz].n} działka poz. ${p.lv}${bs.length ? ': ' + bs.map(b => `${B[b.t].n} poz. ${b.l}`).join(', ') : ''}${p.mg ? `, magazyn poz. ${p.mg}` : ''}${p.g ? `, garaż poz. ${p.g}` : ''}`,
      d: { p: { sz: p.sz, lv: p.lv, la: p.la, lo: p.lo, g: p.g || 0, mg: p.mg || 0 }, b: bs.map(b => ({ t: b.t, l: b.l })) } });
  }
  const got = l.left - Math.max(0, need);
  if (need < 0) earnC(s, curOf(l.lid), -need); // nadwyżka wraca na konto
  l.left = Math.max(0, need); l.miss = 0; l.pen = 0;
  addNews(s, `⚖️ Komornik przejął: ${took.join(', ') || 'nic — brak majątku'}. Pokryto ${mL(got, l.lid)} długu${need < 0 ? `, nadwyżka ${mL(-need, l.lid)} wróciła na konto` : l.left > .5 ? `, nadal do spłaty ${mL(l.left, l.lid)}` : ''}. Przejęte rzeczy idą na licytację w zakładce Ogłoszenia.`);
  if (s === S) setTimeout(() => toast('⚖️ Komornik przejął część majątku — zobacz Wiadomości'), 300);
}
// licytacje komornicze (od innych graczy): cena spada o 10% na dobę gry, najniżej do 30%
let AUC = [];
function listenAuc() { if (!DB || ui.aucUnsub) return; ui.aucUnsub = DB.collection('licytacje').onSnapshot(sn => { AUC = sn.docs.map(d => ({ id: d.id, ...d.data() })); bzRefresh(); }, () => {}); }
const aucPrice = a => a.p0 * Math.max(.3, 1 - .1 * Math.floor(Math.max(0, gNow() - (a.tg || 0)) / DAY));
const aucGar = a => Object.keys(S.L).filter(l => S.L[l].gar && LOC[l].ld === LOC[a.lid].ld && garUsed(S, l) < garCap(S, l) && garCls(S, l) >= VCLS[a.d.k]).sort((x, y) => km(x, a.lid) - km(y, a.lid))[0];
function aucCan(a, pr = aucPrice(a)) { // '' albo powód, dla którego nie da się kupić
  if (!LOC[a.lid] || !a.d) return 'Nieznana miejscowość';
  if (a.k === 'plot') { if (!canOp(a.lid)) return opWhy(a.lid); if (pCount(S.L[a.lid], a.d.p.sz) >= PLIM[LOC[a.lid].t][a.d.p.sz]) return 'Limit działek w tej miejscowości'; }
  if (a.k === 'veh' && !aucGar(a)) return `Potrzebny wolny garaż na tym lądzie${VCLS[a.d.k] ? ` (na ${['małej', 'średniej', 'dużej'][VCLS[a.d.k]]} działce)` : ''}`;
  if (!canL(a.lid, pr)) return `Za mało ${curOf(a.lid)}`;
  return '';
}
function aucBuy(id) {
  const a = AUC.find(x => x.id === id); if (!a || !DB || !USER) return;
  const err = aucCan(a); if (err) { toast(err); return; }
  const ref = DB.collection('licytacje').doc(id);
  DB.runTransaction(tx => tx.get(ref).then(d => { if (!d.exists) return null; tx.delete(ref); return { id: d.id, ...d.data() }; }))
    .then(x => {
      if (!x) { toast('Ktoś już to kupił'); return; }
      const e2 = aucCan(x); if (e2) { const { id: _, ...rest } = x; DB.collection('licytacje').add(rest).catch(() => {}); toast(e2); return; }
      const pr = aucPrice(x); payC(S, curOf(x.lid), pr);
      if (x.k === 'veh') S.veh.push({ id: S.nid++, k: x.d.k, home: aucGar(x), at: x.lid, pos: [x.la, x.lo], st: 'idle', from: null, to: null, g: null, q: 0, eta: 0, dur: 1, lv: x.d.lv || 1, odo: x.d.odo || 0, svc: x.d.svc || 0 });
      else { const L = ensureL(S, x.lid), p = { id: S.nid++, ...x.d.p }; plots(L).push(p); for (const b of x.d.b || []) if (B[b.t]) L.bld.push({ id: S.nid++, t: b.t, l: b.l, st: '', p: p.id }); syncGar(L); }
      addNews(S, `⚖️ Licytacja: kupiono ${x.name} (${LOC[x.lid].n}) za ${mL(pr, x.lid)}`); toast(`Kupiono z licytacji — ${mL(pr, x.lid)}`); $('modal').hidden = true; save(); render(true);
    }).catch(() => toast('Nie udało się kupić (sprawdź reguły Firestore)'));
}
// ===== OGŁOSZENIA: gracze sprzedają pojazdy, działki i działki z zabudową; osobno licytacje komornicze =====
// Wystawiona rzecz wychodzi z firmy (jak towar w ofercie Giełdy), wycofanie ogłoszenia ją oddaje.
// Kupno: transakcja usuwa ogłoszenie i zapisuje płatność dla sprzedającego (payments/{id ogłoszenia}).
let BZ = [];
function listenBz() { if (!DB || ui.bzUnsub) return; ui.bzUnsub = DB.collection('ogloszenia').onSnapshot(sn => { BZ = sn.docs.map(d => ({ id: d.id, ...d.data() })); bzRefresh(); }, () => {}); }
function bzRefresh() {
  if (!S) return;
  const m = $('modal'); if (ui.bzOpen && m && !m.hidden && m.querySelector('.bzDet')) bzOpen(ui.bzOpen.id, ui.bzOpen.s);
  if (ui.tab !== 'bazar') return;
  const ae = document.activeElement;
  if (ae && ae.dataset && (ae.dataset.pq !== undefined || ae.dataset.kq !== undefined || ae.dataset.kpq !== undefined)) return; // nie przerywaj pisania
  if (ae && ae.dataset && ae.dataset.bq !== undefined) { const r = $('bzRes'), n = $('bzCnt'); if (r) { const it = bzList(); r.innerHTML = bzGrid(it); if (n) n.textContent = bzCntTxt(it.length); } }
  else render(false);
}
const BZCAT = [['all', 'Wszystko', '🏷️'], ['veh', 'Pojazdy', '🚚'], ['ai', 'Używane z komisu', '🔑'], ['plot', 'Działki', '🌱'], ['zab', 'Działki z zabudową', '🏭'], ['kom', 'Licytacje komornicze', '⚖️'], ['fav', 'Obserwowane', '♥'], ['moje', 'Moje ogłoszenia', '👤']];
const bzCat = x => x.k === 'veh' ? 'veh' : x.d && x.d.p && ((x.d.b || []).length || x.d.p.g || x.d.p.mg) ? 'zab' : 'plot';
const vMkt = d => VEH[d.k] ? VEH[d.k].cost * (1 + VUP.slice(1, Math.min(VUP.length, d.lv || 1)).reduce((a, x) => a + x.c, 0)) * Math.max(.3, .85 - (d.odo || 0) / 1e6) : 0;
const pMkt = (lid, d) => { const p = d.p; return plotCost(lid, p.sz) * pAF(p.lv) + (p.g ? GAR_BUILD[p.sz] * (1 + .6 * (p.g - 1)) * .8 : 0)
  + (p.mg ? MAGC[p.sz] * (1 + .8 * (Math.pow(10, (p.mg - 1) / (MAGMAX - 1)) - 1)) * .8 : 0) + (d.b || []).reduce((a, b) => a + (B[b.t] ? cumCost(b.t, b.l) * .75 : 0), 0); };
const bzEst = x => !x || !LOC[x.lid] || !x.d ? 0 : x.k === 'veh' ? vMkt(x.d) : pMkt(x.lid, x.d);
const bzMax = est => Math.max(est * 5, 5000);
const bzTitle = (k, lid, d) => k === 'veh' ? `${VEH[d.k].n}${d.lv > 1 ? ', ' + VUP[d.lv - 1].n.toLowerCase() : ''}` :
  `${PSZ[d.p.sz].n} działka${(d.b || []).length ? ': ' + d.b.map(b => B[b.t] ? B[b.t].n : b.t).join(', ') : d.p.g || d.p.mg ? ' z ' + [d.p.g ? 'garażem' : '', d.p.mg ? 'magazynem' : ''].filter(Boolean).join(' i ') : ''}`;
const bzVehD = u => ({ k: u.k, lv: vLv(u), odo: Math.round(u.odo || 0), svc: u.svc || 0, home: u.home || null });
const bzPlotD = (L, p) => ({ p: { sz: p.sz, lv: p.lv, la: p.la, lo: p.lo, g: p.g || 0, mg: p.mg || 0 },
  b: L.bld.filter(b => b.p === p.id && B[b.t]).map(b => ({ t: b.t, l: b.l, pw: b.pw || 1, ...(b.auto === false ? { auto: false } : {}) })) });
const bzVehErr = u => u.st !== 'idle' || u.pend ? 'w trasie — wystawisz, gdy wróci' : u.q > 0 ? 'ma towar na pace' : '';
function bzPlotErr(lid, L, p) {
  if (!p.g) return '';
  const vs = S.veh.filter(v => v.home === lid), cap = garCap(S, lid) - p.g * GSLOT[p.sz], cls = plots(L).filter(x => x !== p && x.g).reduce((a, x) => Math.max(a, x.sz), -1);
  if (vs.length > cap) return `w garażu ${pl(vs.length, 'stoi', 'stoją', 'stoi')} ${vs.length} ${pl(vs.length, 'pojazd', 'pojazdy', 'pojazdów')} — najpierw je sprzedaj albo wystaw`;
  if (vs.some(v => VCLS[v.k] > cls)) return 'w tym garażu stoją ciężarówki/TIR-y, a innego takiego garażu tu nie masz';
  return '';
}
const bzMine = () => {
  const vs = S.veh.map(u => ({ key: 'v' + u.id, k: 'veh', lid: u.st === 'idle' ? u.at : u.home, u, d: bzVehD(u), err: bzVehErr(u) }));
  const ps = Object.entries(S.L).flatMap(([lid, L]) => plots(L).map(p => ({ key: `p${lid}|${p.id}`, k: 'plot', lid, p, d: bzPlotD(L, p), err: bzPlotErr(lid, L, p) })));
  return { veh: vs, plot: ps };
};
// ----- używane auta od komisów i firm (komputer): co dobę gry nowe ogłoszenia, każde wisi 3 doby -----
const AI_SELL = [['Auto Komis Nowak', '#5B8DEF'], ['Komis Pod Lasem', '#3FB27F'], ['Euro Trucks', '#C2185B'], ['Leasing Plus — auta po leasingu', '#00897B'],
  ['Auto-Handel Wiśniewski', '#8E6CEF'], ['Trans-Max (wyprzedaż floty)', '#F4511E'], ['Firma Transportowa Zieliński', '#546E7A'], ['Ciężarówki Kowalczyk', '#B8860B']];
const AI_DESC = ['Serwisowany w ASO, książka serwisowa.', 'Bezwypadkowy.', 'Po leasingu, pierwszy właściciel.', 'Faktura VAT.', 'Nowe opony.', 'Zadbany, garażowany.', 'Klimatyzacja sprawna.', 'Sprzedaję, bo zmniejszam flotę.'];
const AI_PER_DAY = 5, AI_DAYS = 3;
const gAgo = ms => { const h = Math.floor(ms / HOUR); return h < 1 ? 'przed chwilą' : h < 24 ? `${h} h temu` : h < 48 ? 'wczoraj' : `${Math.floor(h / 24)} doby temu`; };
function aiUsed() {
  const now = gNow(), di = Math.floor(now / DAY), hq = LOC[S.hl] ? S.hl : Object.keys(S.L)[0], l0 = LOC[hq], out = []; if (!l0) return out;
  const own = [hq, ...Object.keys(S.L)].filter(id => LOC[id] && LOC[id].ld === l0.ld), ccs = new Set(own.map(id => LOC[id].cc)), pk = 'ai' + own.join(','); // w krajach, gdzie masz firmę, do 350 km od Twoich miejscowości
  const pool = NEAR[pk] || (NEAR[pk] = LOCS.filter(l => l.ld === l0.ld && ccs.has(l.cc) && (l.t === 'm' || own.includes(l.id)) && own.some(id => km(id, l.id) < 350)).map(l => l.id));
  if (!pool.length) return out;
  for (let day = di - AI_DAYS + 1; day <= di; day++) for (let i = 0; i < AI_PER_DAY; i++) {
    const id = `ai${day}-${i}`; if ((S.aiB || {})[id]) continue;
    const r = n => hashS(id + ':' + n) % 10000 / 10000, tg = day * DAY + r(9) * DAY; if (tg > now) continue;
    const k = r(1) < .45 ? 'van' : r(1) < .8 ? 'truck' : 'tir', x2 = r(2), lv = x2 < .55 ? 1 : x2 < .75 ? 2 : x2 < .88 ? 3 : x2 < .96 ? 4 : 5;
    const odo = Math.round((15000 + Math.pow(r(3), 1.5) * 685000) / 1000) * 1000, d = { k, lv, odo, svc: Math.max(0, odo - Math.round(r(4) * SVC_KM)) };
    const lid = pool[Math.floor(r(5) * pool.length)], sl = AI_SELL[Math.floor(r(6) * AI_SELL.length)], est = vMkt(d);
    const deal = r(7) < .12, price = Math.max(500, Math.round(est * (deal ? .62 + r(8) * .1 : .84 + r(8) * .34) / 100) * 100);
    const desc = [odo < 100000 ? 'Mały przebieg.' : odo > 450000 ? 'Duży przebieg, ale jeździ codziennie — cena do tego dopasowana.' : '', lv > 1 ? `Doposażony: ${VUP.slice(1, lv).map(x => x.n.toLowerCase()).join(', ')}.` : '',
      AI_DESC[hashS(id + 'a') % AI_DESC.length], AI_DESC[hashS(id + 'b') % AI_DESC.length], SVC_KM - (odo - d.svc) < 2500 ? 'Niedługo przegląd.' : '', deal ? 'Pilnie — szybka sprzedaż.' : ''].filter((t, j, a) => t && a.indexOf(t) === j).join(' ');
    out.push({ id, src: 'ai', k: 'veh', lid, la: LOC[lid].la, lo: LOC[lid].lo, price, d, name: bzTitle('veh', lid, d), from: sl[0], col: sl[1], desc, ts: Date.now() - (now - tg), when: gAgo(now - tg), left: day + AI_DAYS * 1 - now / DAY });
  }
  return out;
}
const aiFee = x => { const h = aucGar(x); return h ? Math.round(km(x.lid, h) * 1.25 * 1.5) : 0; }; // komis dowozi auto do garażu (~6 zł/km)
function aiBuy(id) {
  const x = bzFind(id, 'ai'); ui.bzArm = null; if (!x) { toast('Ogłoszenie już nieaktualne'); return; }
  const fee = aiFee(x), e = aucCan(x, x.pr + fee); if (e) { toast(e); bzOpen(id, 'ai'); return; }
  payC(S, curOf(x.lid), x.pr + fee); bzGive(x, false); const u = S.veh[S.veh.length - 1]; u.at = u.home; delete u.pos; /* dowieziony do garażu */ const di = Math.floor(gNow() / DAY), b = S.aiB || (S.aiB = {}); b[id] = di;
  for (const k in b) if (b[k] < di - AI_DAYS - 1) delete b[k];
  addNews(S, `🔑 Kupiono używany: ${x.name} od ${x.from} (${LOC[x.lid].n}) za ${mL(x.pr, x.lid)}${fee ? ` + dowóz ${mL(fee, x.lid)}` : ''} — czeka w garażu: ${LOC[u.home] ? LOC[u.home].n : '?'}`); toast(`Kupione — auto dowiezione do garażu`);
  $('modal').hidden = true; save(); render(true);
}
function bzList() { // ogłoszenia + licytacje + komisy po filtrach
  const me = USER && USER.uid, cat = ui.bzC || 'all', q = (ui.bzQ || '').trim().toLowerCase(), fav = S.bzFav || {};
  const hqs = Object.keys(S.L).length ? Object.keys(S.L) : [S.hl], dist = lid => Math.min(...hqs.map(h => km(h, lid)));
  let it = [...BZ.filter(x => LOC[x.lid] && x.d && (x.k === 'veh' ? VEH[x.d.k] : x.d.p)).map(x => ({ ...x, src: 'bz', pr: x.price, cat: bzCat(x) })),
    ...AUC.filter(a => LOC[a.lid] && a.d && (a.k === 'veh' ? VEH[a.d.k] : a.d.p)).map(a => ({ ...a, src: 'auc', pr: aucPrice(a), cat: bzCat(a) })),
    ...aiUsed().map(a => ({ ...a, pr: a.price, cat: 'veh' }))];
  it = it.filter(x => cat === 'all' ? true : cat === 'kom' ? x.src === 'auc' : cat === 'ai' ? x.src === 'ai' : cat === 'moje' ? x.src === 'bz' && x.uid === me : cat === 'fav' ? fav[x.id] : x.cat === cat);
  if (q) it = it.filter(x => [x.name, LOC[x.lid].n, x.from, x.desc, rName(LOC[x.lid]), cName(LOC[x.lid].cc)].some(t => t && String(t).toLowerCase().includes(q)));
  const so = ui.bzS || 'new';
  for (const x of it) x.km = dist(x.lid);
  return it.sort(so === 'cheap' ? (a, b) => a.pr - b.pr : so === 'exp' ? (a, b) => b.pr - a.pr : so === 'near' ? (a, b) => a.km - b.km : (a, b) => (b.ts || 0) - (a.ts || 0));
}
const bzCntTxt = n => `${n.toLocaleString('pl-PL')} ${pl(n, 'ogłoszenie', 'ogłoszenia', 'ogłoszeń')}`;
const bzWhen = ts => { if (!ts) return ''; const d = new Date(ts), n = new Date(), hm = d.toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' }), y = new Date(n); y.setDate(n.getDate() - 1);
  return d.toDateString() === n.toDateString() ? `dzisiaj o ${hm}` : d.toDateString() === y.toDateString() ? `wczoraj o ${hm}` : d.toLocaleDateString('pl-PL', { day: 'numeric', month: 'long' }); };
function bzPic(x) { // „zdjęcie” ogłoszenia: pojazd z boku albo plan działki z góry
  const col = esc(x.src === 'auc' ? '#7d8a99' : x.col || '#FFB23E');
  if (x.k === 'veh') {
    const k = x.d.k, lv = x.d.lv || 1, wh = (cx, r = 10) => `<circle cx="${cx}" cy="93" r="${r}" class="bzW"/><circle cx="${cx}" cy="93" r="${r * .38}" class="bzHub"/>`;
    const tr = lv >= 4 ? `<rect x="${k === 'van' ? 4 : 2}" y="${k === 'van' ? 58 : 50}" width="${k === 'van' ? 30 : 18}" height="${k === 'van' ? 30 : 38}" rx="2" fill="${col}" opacity=".8"/><rect x="${k === 'van' ? 34 : 20}" y="84" width="6" height="3" class="bzDk"/>` + wh(k === 'van' ? 19 : 11, 7) : '';
    const body = k === 'van' ? `<rect x="40" y="46" width="92" height="44" rx="5" fill="${col}"/><path d="M132 56h17l15 17v17h-32z" fill="${col}"/><path d="M136 60h11l11 13h-22z" class="bzGl"/>${wh(62)}${wh(146)}`
      : k === 'truck' ? `<rect x="22" y="${lv >= 3 ? 24 : 32}" width="112" height="${lv >= 3 ? 64 : 56}" rx="3" fill="${col}"/><rect x="138" y="46" width="38" height="44" rx="7" fill="${col}"/><rect x="148" y="52" width="24" height="15" rx="3" class="bzGl"/>${wh(48, 11)}${wh(108, 11)}${wh(160, 11)}`
      : `<rect x="8" y="${lv >= 3 ? 22 : 28}" width="130" height="${lv >= 3 ? 64 : 58}" rx="3" fill="${col}"/><rect x="142" y="40" width="42" height="50" rx="7" fill="${col}"/><rect x="152" y="46" width="28" height="16" rx="3" class="bzGl"/>${wh(24)}${wh(46)}${wh(116)}${wh(158)}${wh(176)}`;
    return `<svg viewBox="0 0 200 120" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="200" height="120" class="bzSky"/><rect y="103" width="200" height="17" class="bzRd"/><path d="M0 111h200" class="bzLn"/>${tr}${body}</svg>`;
  }
  const p = x.d.p, bs = x.d.b || [], items = [...(p.g ? [['🅿️', 'G']] : []), ...(p.mg ? [['📦', 'M']] : []), ...bs.map(b => [(DEP.find(e => B[b.t] && e.id === B[b.t].d) || { i: '🏭' }).i, 'B'])];
  const n = Math.max(p.lv || 1, items.length), cols = n <= 2 ? n : n <= 4 ? 2 : 3, rows = Math.ceil(n / cols), W = 128, H = 92, x0 = 36, y0 = 14, cw = (W - 8) / cols, ch = (H - 8) / rows;
  let cells = '';
  for (let i = 0; i < n; i++) { const cx = x0 + 4 + (i % cols) * cw, cy = y0 + 4 + Math.floor(i / cols) * ch, it = items[i];
    cells += it ? `<rect x="${cx + 3}" y="${cy + 3}" width="${cw - 6}" height="${ch - 6}" rx="3" class="bzB ${it[1]}"/><text x="${cx + cw / 2}" y="${cy + ch / 2 + 7}" class="bzE">${it[0]}</text>`
      : `<rect x="${cx + 3}" y="${cy + 3}" width="${cw - 6}" height="${ch - 6}" rx="3" class="bzFree"/>`; }
  return `<svg viewBox="0 0 200 120" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="200" height="120" class="bzGr"/><path d="M0 8h200M0 112h200" class="bzRd2"/>
    <rect x="${x0}" y="${y0}" width="${W}" height="${H}" class="bzLot"/>${cells}<rect x="${x0}" y="${y0}" width="${W}" height="${H}" class="bzFence"/></svg>`;
}
const bzTags = (x, mine) => `<div class="bzTags">${x.src === 'auc' ? '<span class="kom">Komornik</span>' : x.src === 'ai' ? '<span class="ai">Komis</span>' : mine ? '<span class="me">Twoje</span>' : ''}${x.k === 'veh' ? (x.d.lv > 1 ? `<span>poz. ${x.d.lv}/${VUP.length}</span>` : '') : `<span>${Math.round(pSide(x.d.p))}×${Math.round(pSide(x.d.p))} m</span>`}</div>`;
function bzCard(x) {
  const fav = (S.bzFav || {})[x.id], mine = x.src === 'bz' && USER && x.uid === USER.uid, cut = x.src === 'auc' && x.pr < x.p0 - 1;
  return `<div class="bzCard" data-a="bzOpen" data-id="${x.id}" data-s="${x.src}" role="button" tabindex="0">
    <div class="bzPic">${bzPic(x)}${bzTags(x, mine)}
      <button class="bzFav ${fav ? 'on' : ''}" data-a="bzFav" data-id="${x.id}" aria-label="Obserwuj">${fav ? '♥' : '♡'}</button></div>
    <div class="bzInfo"><div class="bzT">${esc(x.name)}</div>
      <div class="bzP">${mL(x.pr, x.lid)}${cut ? ` <s>${mL(x.p0, x.lid)}</s>` : ''}</div>
      <div class="bzL">${esc(LOC[x.lid].n)} · ${x.src === 'auc' ? `${Math.round(x.km)} km` : x.when || bzWhen(x.ts)}</div></div></div>`;
}
const bzGrid = it => it.length ? it.slice(0, 60).map(bzCard).join('') : `<div class="bzEmpty"><b>${ui.bzQ ? 'Nic nie pasuje do wyszukiwania' : (ui.bzC || 'all') === 'moje' ? 'Nie masz wystawionych ogłoszeń' : 'Brak ogłoszeń w tej kategorii'}</b><span>${(ui.bzC || 'all') === 'moje' ? 'Wystaw pojazd albo działkę — kupi ją inny gracz.' : 'Zajrzyj później albo dodaj własne ogłoszenie.'}</span>${['kom', 'ai'].includes(ui.bzC) || !USER || !DB ? '' : '<button class="btn p s" data-a="bzNew">Dodaj ogłoszenie</button>'}</div>`;
// ===== PRZEGLĄDARKA (zakładka Ogłoszenia): pełny ekran, karty stron, pasek adresu, historia, wczytywanie =====
const BR_K = ['bz', 'kt', 'pr', 'kp'];
const brSite = k => ({ bz: { host: 'bazar.xyx', ic: '🏷️', cats: BZCAT, k: 'bzC', q: 'bzQ' }, kt: { host: 'kontrakty.xyx', ic: '📄', cats: KTCAT, k: 'ktC', q: 'ktQ' }, pr: { host: 'praca.xyx', ic: '👷', cats: PRCAT, k: 'prC', q: 'prQ' }, kp: { host: 'kadry.xyx', ic: '🪪', cats: KPCAT, k: 'kpC', q: 'kpQ' } })[k];
const slug = t => String(t).toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const brCur = () => ui.brErr ? 'err' : ui.bzSite === 'home' ? 'home' : BR_K.includes(ui.bzSite) ? ui.bzSite : 'bz';
function brUrl() {
  const s = brCur(); if (s === 'home') return 'xyx://start'; if (s === 'err') return ui.brErr;
  const o = brSite(s), c = ui[o.k] || 'all', cat = o.cats.find(x => x[0] === c), q = ui[o.q];
  if (s !== 'kp' && !(S.brAcc || {})[s]) return o.host + '/rejestracja';
  if (!lgOn(s)) return o.host + '/logowanie';
  if (s === 'kp' && ui.kpId != null) { const d = (S.drv || []).find(x => x.id == ui.kpId); return `${o.host}/pracownik/${ui.kpId}${d ? '-' + slug(d.n) : ''}`; }
  return o.host + (c !== 'all' && cat ? '/' + slug(cat[1]) : '') + (q ? '?q=' + String(q).trim().replace(/\s+/g, '+') : '');
}
const brState = () => { const s = brCur(); return { s, c: BR_K.includes(s) ? ui[brSite(s).k] || 'all' : null, err: ui.brErr || null, id: s === 'kp' ? ui.kpId ?? null : null }; };
const brSame = (a, b) => a.s === b.s && a.c === b.c && a.err === b.err && (a.id ?? null) === (b.id ?? null);
function brApply(st) {
  ui.brErr = st.s === 'err' ? st.err : null;
  if (st.s !== 'err') ui.bzSite = st.s;
  if (st.c && BR_K.includes(st.s)) ui[brSite(st.s).k] = st.c;
  if (st.s === 'kp') ui.kpId = st.id ?? null;
  ui.bzMore = ui.ktMore = ui.prMore = 1; ui.bzCatX = null; ui.bzArm = null;
}
function brLoad(ms) { // animacja wczytywania strony
  clearTimeout(ui.brT); if (RM || !(ms > 0)) { ui.brL = null; return; }
  ui.brL = { t0: Date.now(), ms };
  ui.brT = setTimeout(() => { ui.brL = null; ui.brDone = Date.now(); if (ui.tab === 'bazar') render(true); }, ms);
}
function brNav(st, ms = 550) { // przejście na stronę: historia + wczytywanie
  const cur = brState();
  if (!ui.bh) { ui.bh = [cur]; ui.bhi = 0; }
  if (!brSame(cur, st)) { ui.bh = ui.bh.slice(0, ui.bhi + 1); ui.bh.push(st); if (ui.bh.length > 40) ui.bh.shift(); ui.bhi = ui.bh.length - 1; }
  $('modal').hidden = true; brApply(st); brLoad(ms); $('view').scrollTop = 0;
}
function brGoUrl(t0) { // pasek adresu: adres strony albo szukanie na bieżącej stronie
  const t = String(t0 || '').trim().replace(/^[a-z]+:\/\//i, '').replace(/^www\./i, ''), tl = t.toLowerCase(); if (!t) return;
  if (/^(start|home|xyx:?\/*start)$/.test(tl) || /^xyx:/i.test(String(t0).trim())) return brNav({ s: 'home', c: null, err: null }, 450);
  const bare = BR_K.find(k => brSite(k).host.split('.')[0] === tl);
  if (bare) return brNav({ s: bare, c: 'all', err: null }, 600);
  const m = tl.match(/^([a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,})(\/[^?#]*)?(\?[^#]*)?$/);
  if (!m) { const s = BR_K.includes(brCur()) ? brCur() : 'bz', o = brSite(s); ui[o.q] = t; return brNav({ s, c: ui[o.k] || 'all', err: null }, 450); }
  const site = BR_K.find(k => brSite(k).host === m[1]);
  if (!site) return brNav({ s: 'err', c: null, err: m[1] }, 800);
  const parts = decodeURIComponent((m[2] || '/').slice(1)).split('/'), path = parts[0], o = brSite(site), cat = o.cats.find(x => slug(x[1]) === path || x[0] === path);
  if (site === 'kp' && path === 'pracownik') { const id = parseInt(parts[1], 10); return brNav({ s: 'kp', c: ui.kpC || 'all', err: null, id: (S.drv || []).some(d => d.id === id) ? id : null }, 450); }
  const q = m[3] ? new URLSearchParams(m[3]).get('q') : null; ui[o.q] = q || '';
  brNav({ s: site, c: cat ? cat[0] : 'all', err: null }, 600);
}
const BRI = { // ikony paska
  back: '<svg viewBox="0 0 24 24"><path d="M15.4 5.4 14 4l-8 8 8 8 1.4-1.4L8.8 12z"/></svg>',
  fwd: '<svg viewBox="0 0 24 24"><path d="M8.6 5.4 10 4l8 8-8 8-1.4-1.4 6.6-6.6z"/></svg>',
  rel: '<svg viewBox="0 0 24 24"><path d="M17.7 6.3A8 8 0 1 0 19.7 14h-2.1a6 6 0 1 1-1.3-6.3L13 11h7V4z"/></svg>',
  stop: '<svg viewBox="0 0 24 24"><path d="m6.4 5 5.6 5.6L17.6 5 19 6.4 13.4 12l5.6 5.6-1.4 1.4-5.6-5.6L6.4 19 5 17.6l5.6-5.6L5 6.4z"/></svg>',
  home: '<svg viewBox="0 0 24 24"><path d="M12 3 2 11h3v9h6v-6h2v6h6v-9h3z"/></svg>',
  lock: '<svg viewBox="0 0 24 24"><path d="M12 2a5 5 0 0 0-5 5v3H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2h-1V7a5 5 0 0 0-5-5Zm-3 8V7a3 3 0 1 1 6 0v3z"/></svg>',
  warn: '<svg viewBox="0 0 24 24"><path d="M12 2 1 21h22zm1 15h-2v-2h2zm0-4h-2V9h2z"/></svg>'
};
function brChrome() {
  const cur = brCur(), L = ui.brL, el = L ? Date.now() - L.t0 : 0, done = !L && ui.brDone && Date.now() - ui.brDone < 700, fresh = ui.brOpen && Date.now() - ui.brOpen < 600;
  const tabs = BR_K.map(k => { const o = brSite(k), on = cur === k; const bd = k === 'kp' && S && msgNew(S) ? `<sup class="brBadge">${msgNew(S)}</sup>` : ''; return `<button class="brTab ${on ? 'on' : ''}" data-a="brTab" data-v="${k}" aria-label="${o.host}"><i>${on && L ? '<b class="brSpin"></b>' : o.ic}${bd}</i><span>${o.host}</span></button>`; }).join('');
  const ic = L ? '<b class="brSpin"></b>' : cur === 'err' ? BRI.warn : cur === 'home' ? BRI.home : BRI.lock;
  return `<div class="brC ${fresh ? 'brIn' : ''}"><div class="brTabs">${tabs}</div>
    <div class="brBar"><button class="brB" data-a="brBack" ${ui.bhi > 0 ? '' : 'disabled'} aria-label="Wstecz">${BRI.back}</button><button class="brB" data-a="brFwd" ${ui.bh && ui.bhi < ui.bh.length - 1 ? '' : 'disabled'} aria-label="Dalej">${BRI.fwd}</button>
      <label class="brUrl ${cur === 'err' ? 'err' : ''}"><i>${ic}</i><input data-url value="${esc(brUrl())}" enterkeyhint="go" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Adres strony"><button class="brB s" data-a="${L ? 'brStop' : 'brReload'}" aria-label="${L ? 'Zatrzymaj' : 'Odśwież'}">${L ? BRI.stop : BRI.rel}</button></label>
      <button class="brB" data-a="brHome" aria-label="Strona startowa">${BRI.home}</button></div>
    <div class="brProg ${L ? 'run' : done ? 'done' : ''}" style="--d:${L ? L.ms : 0}ms;--el:-${el}ms"><i></i></div></div>`;
}
function brSkel(s) { // szkielet strony w trakcie wczytywania
  const ln = (w, h = 12) => `<i class="sk" style="width:${w};height:${h}px"></i>`;
  let h = `<div class="skTop">${ln('42%', 28)}${s === 'home' ? '' : ln('36%', 40)}</div>`;
  if (s === 'home' || s === 'err') return `<div class="brSk">${h}${Array.from({ length: 3 }, () => `<div class="skRow tall"><i class="sk skAv"></i><div class="grow">${ln('60%', 16)}${ln('85%')}${ln('40%')}</div></div>`).join('')}</div>`;
  h += `<i class="sk skSearch"></i><div class="skCats">${Array.from({ length: 5 }, () => '<i class="sk skC"></i>').join('')}</div>`;
  if (s === 'bz') h += `<div class="skGrid">${Array.from({ length: 6 }, () => `<div class="skCard"><i class="sk skImg"></i>${ln('85%')}${ln('55%', 18)}</div>`).join('')}</div>`;
  else h += Array.from({ length: 7 }, () => `<div class="skRow"><i class="sk skAv"></i><div class="grow">${ln('72%')}${ln('48%')}</div>${ln('16%', 20)}</div>`).join('');
  return `<div class="brSk">${h}</div>`;
}
function brHomePage() { // xyx://start
  const nBz = BZ.length + AUC.length + aiUsed().length, nKt = ktAi().length + KT.filter(x => x.st === 'open').length, nPr = drvPool(S).length + PR.length;
  const apps = (S.jobs || []).filter(a => a.st === 'on').reduce((a, j) => a + (j.apps || []).length, 0), cts = (S.ct || []).filter(c => c.st === 'on').length;
  const tile = (k, d, n, x) => { const a = k === 'kp' ? { mail: kpMail() } : (S.brAcc || {})[k], on = a && lgOn(k);
    return `<div class="brTile"><button class="brTileM" data-a="brTab" data-v="${k}"><span class="brTi">${brSite(k).ic}</span><span class="grow"><b>${brSite(k).host}</b><small>${d}</small><small class="pos">${n}${x ? ` · ${x}` : ''}</small></span></button>
      <div class="brAccL"><span>${!a ? '👤 bez konta' : on ? `🟢 zalogowano: ${esc(a.mail || '')}` : '⚪ wylogowano'}</span>${on ? `<button class="lnk" data-a="lgOut" data-v="${k}">Wyloguj</button>` : ''}</div></div>`; };
  return `<div class="brHome"><div class="brHL">xyx<span>://start</span></div><div class="mut small" style="margin:-4px 0 14px">Strony w sieci XyxWord. Wpisz adres albo szukaj w pasku u góry.</div>
    ${tile('bz', 'Pojazdy, działki, komis i licytacje komornicze', `${nBz.toLocaleString('pl-PL')} ${pl(nBz, 'ogłoszenie', 'ogłoszenia', 'ogłoszeń')}`, '')}
    ${tile('kt', 'Kontrakty od firm i od graczy', `${nKt.toLocaleString('pl-PL')} ${pl(nKt, 'kontrakt', 'kontrakty', 'kontraktów')}`, cts ? `Twoich przyjętych: ${cts}` : '')}
    ${tile('pr', 'Kierowcy szukający pracy i ogłoszenia o pracę', `${nPr.toLocaleString('pl-PL')} ${pl(nPr, 'kandydat', 'kandydatów', 'kandydatów')}`, apps ? `📨 zgłoszenia: ${apps}` : '')}
    ${tile('kp', 'Panel pracownika: Twoi kierowcy, pojazdy, zmiany, płace', `${(S.drv || []).length} ${pl((S.drv || []).length, 'pracownik', 'pracowników', 'pracowników')}`, [msgNew(S) ? `✉️ wiadomości: ${msgNew(S)}` : '', S.veh.filter(u => !drvsOf(S, u).length).length ? `⚠️ aut bez kierowcy: ${S.veh.filter(u => !drvsOf(S, u).length).length}` : ''].filter(Boolean).join(' · '))}</div>`;
}
function brErrPage() {
  return `<div class="brErr"><div class="brErrI">🔌</div><h2>Nie można otworzyć tej strony</h2><p>Adres <b>${esc(ui.brErr)}</b> nie istnieje w sieci XyxWord.</p><p class="mut small">ERR_NAME_NOT_RESOLVED</p>
    <div class="brErrL">${BR_K.map(k => `<button class="btn" data-a="brTab" data-v="${k}">${brSite(k).ic} ${brSite(k).host}</button>`).join('')}</div></div>`;
}
// ----- konto na stronie (pierwsze wejście): formularz + animacja zakładania -----
const ACC_INFO = {
  bz: { t: 'Kupuj i sprzedawaj pojazdy, działki i zakłady', p: [['🚚', 'Wystawiaj pojazdy i działki'], ['⚖️', 'Licytacje komornicze'], ['♥', 'Obserwuj ogłoszenia']] },
  kt: { t: 'Kontrakty od firm i od innych graczy', p: [['🏭', 'Kontrakty firm w Twojej okolicy'], ['🔒', 'Własne zlecenia z blokadą pieniędzy'], ['👤', 'Kontrakty innych graczy']] },
  pr: { t: 'Znajdź kierowców do swojej floty', p: [['📄', 'Baza kandydatów z CV'], ['📋', 'Ogłoszenia o pracę'], ['🏢', 'Kierowcy z innych firm']] }
};
const ACC_STEPS = ['Sprawdzanie danych firmy', 'Tworzenie konta', 'Wysyłanie e-maila powitalnego'];
const ACC_MS = 3100;
const accMail = () => `${slug(S.name || 'firma').replace(/-/g, '.') || 'firma'}@poczta.xyx`;
function accPage(k) {
  const o = brSite(k), I = ACC_INFO[k], run = ui.accRun && ui.accRun.k === k ? ui.accRun : null, logo = `${o.host.split('.')[0]}<span>.xyx</span>`;
  if (run) {
    const el = Date.now() - run.t0;
    return `<div class="acc"><div class="accLogo">${logo}</div><div class="accCard accRun" style="--el:-${el}ms">
      <div class="accBig"><i class="ring"></i><svg class="accCk" viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="24"/><path d="M15 27l7 7 15-15"/></svg></div>
      <ul class="accSteps">${ACC_STEPS.map((t, i) => `<li style="--d:${150 + i * 560}ms;--k:${700 + i * 560}ms"><span class="st"><i class="sp"></i><i class="ok">✓</i></span>${t}</li>`).join('')}</ul>
      <div class="accDone"><b>Konto założone!</b><span>Witaj, ${esc(S.name)} 👋</span><small>Zalogowano na ${o.host} jako ${esc(run.mail)}</small></div></div></div>`;
  }
  const pw = ui.accPw || (ui.accPw = Array.from({ length: 12 }, (_, i) => 'abcdefghkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!#'[Math.floor(Math.random() * 56)]).join(''));
  return `<div class="acc"><div class="accLogo">${logo}</div><div class="accCard">
    <h2>Załóż konto</h2><p class="mut">${I.t}</p>
    <ul class="accPerks">${I.p.map(([i, t]) => `<li><span>${i}</span>${t}</li>`).join('')}</ul>
    <label class="f">Firma</label><input value="${esc(S.name)}" disabled>
    <label class="f" for="accMail">E-mail</label><input id="accMail" type="email" inputmode="email" autocomplete="off" autocapitalize="off" value="${esc(ui.accMailV || accMail())}">
    <label class="f" for="accPw">Hasło</label><div class="accPw"><input id="accPw" type="password" value="${esc(pw)}" autocomplete="new-password"><span class="accMeter"><i></i></span><small>silne hasło</small></div>
    <label class="accTos" id="accTosL"><input type="checkbox" id="accTos"><span>Akceptuję regulamin serwisu ${o.host}</span></label>
    <button class="btn p accGo" data-a="accGo" data-v="${k}">Załóż konto</button>
    <div class="mut small" style="text-align:center;margin-top:8px">Konto jest bezpłatne · zakładasz je raz</div></div></div>`;
}
function accGo(k) {
  const mail = ($('accMail') || {}).value || '', tos = $('accTos');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail.trim())) { toast('Wpisz poprawny e-mail'); return; }
  if (!tos || !tos.checked) { const l = $('accTosL'); if (l) { l.classList.remove('shake'); void l.offsetWidth; l.classList.add('shake'); } toast('Zaakceptuj regulamin'); return; }
  ui.accMailV = mail.trim();
  const done = () => { (S.brAcc = S.brAcc || {})[k] = { mail: mail.trim(), t: Date.now() }; addNews(S, `📧 Założono konto na ${brSite(k).host} (${mail.trim()})`); ui.accRun = null; ui.accPw = null; brLoad(500); save(); if (ui.tab === 'bazar') render(true); };
  if (RM) { done(); return; }
  ui.accRun = { k, mail: mail.trim(), t0: Date.now() }; clearTimeout(ui.accT); ui.accT = setTimeout(done, ACC_MS);
}
// ----- logowanie na stronę: e-mail i hasło wpisują się same, gracz klika „Zaloguj” -----
const lgOn = k => !!((ui.brIn || {})[k] || ((S.brAcc || {})[k] || {}).rem);
const LG = { st: 450, ce: 55, gap: 300, cp: 85, pn: 12 };
function lgState(k) {
  const r = ui.lgRun && ui.lgRun.k === k ? ui.lgRun : (ui.lgRun = { k, t0: Date.now() });
  const mail = k === 'kp' ? kpMail() : ((S.brAcc || {})[k] || {}).mail || accMail(), el = RM ? 1e9 : Date.now() - r.t0;
  const e1 = LG.st + mail.length * LG.ce, p0 = e1 + LG.gap, p1 = p0 + LG.pn * LG.cp;
  const ne = el < LG.st ? 0 : Math.min(mail.length, Math.floor((el - LG.st) / LG.ce) + 1), np = el < p0 ? 0 : Math.min(LG.pn, Math.floor((el - p0) / LG.cp) + 1);
  return { mail, ne, np, f: el < LG.st ? '' : el < e1 ? 'm' : el < p1 ? 'p' : '', ready: el >= p1 };
}
function lgTick() { // wpisywanie bez przerysowania strony
  if (ui.lgI) return;
  ui.lgI = setInterval(() => {
    const r = ui.lgRun, m = $('lgM'), p = $('lgP'), b = $('lgBtn');
    if (!r || !m || !p || !b || ui.tab !== 'bazar') { clearInterval(ui.lgI); ui.lgI = null; return; }
    const x = lgState(r.k);
    m.querySelector('.tx').textContent = x.mail.slice(0, x.ne); p.querySelector('.tx').textContent = '•'.repeat(x.np);
    m.classList.toggle('on', x.f === 'm'); p.classList.toggle('on', x.f === 'p');
    if (x.ready) { if (!(ui.lgGo && ui.lgGo.k === r.k)) { b.disabled = false; b.classList.add('ready'); } clearInterval(ui.lgI); ui.lgI = null; }
  }, 30);
}
function lgPage(k) {
  const o = brSite(k), x = lgState(k), go = ui.lgGo && ui.lgGo.k === k;
  if (!x.ready) setTimeout(lgTick, 0);
  return `<div class="acc"><div class="accLogo">${o.host.split('.')[0]}<span>.xyx</span></div><div class="accCard lg">
    <h2>Zaloguj się</h2><p class="mut">${k === 'kp' ? `Panel pracownika · ${esc(S.name)}` : `Witaj ponownie w ${o.host}`}</p>
    <label class="f">E-mail</label><div class="lgF ${x.f === 'm' ? 'on' : ''}" id="lgM"><span class="tx">${esc(x.mail.slice(0, x.ne))}</span><i class="caret"></i></div>
    <label class="f">Hasło</label><div class="lgF pw ${x.f === 'p' ? 'on' : ''}" id="lgP"><span class="tx">${'•'.repeat(x.np)}</span><i class="caret"></i></div>
    <div class="lgRow"><label class="accTos"><input type="checkbox" id="lgRem" ${ui.lgRem ? 'checked' : ''}><span>Zapamiętaj mnie</span></label><span class="mut small">Nie pamiętasz hasła?</span></div>
    <button class="btn p accGo lgBtn ${x.ready && !go ? 'ready' : ''}" id="lgBtn" data-a="lgGo" data-v="${k}" ${x.ready && !go ? '' : 'disabled'}>${go ? '<b class="brSpin"></b>Logowanie…' : 'Zaloguj'}</button>
    <div class="mut small" style="text-align:center;margin-top:10px">Zalogujesz się raz na każde uruchomienie gry — chyba że zaznaczysz „Zapamiętaj mnie”.</div></div></div>`;
}
function lgGo(k) {
  if (ui.lgGo || !lgState(k).ready) return;
  const rem = !!($('lgRem') || {}).checked; ui.lgRem = rem; ui.lgGo = { k, t0: Date.now() };
  clearTimeout(ui.lgT);
  ui.lgT = setTimeout(() => { (ui.brIn = ui.brIn || {})[k] = 1; if (rem) { S.brAcc = S.brAcc || {}; (S.brAcc[k] = S.brAcc[k] || { mail: lgState(k).mail, t: Date.now() }).rem = 1; } ui.lgGo = null; ui.lgRun = null; toast(`Zalogowano na ${brSite(k).host}`); brLoad(550); save(); if (ui.tab === 'bazar') render(true); }, RM ? 0 : 950);
}
function lgOut(k) { if (ui.brIn) delete ui.brIn[k]; if (S.brAcc && S.brAcc[k]) delete S.brAcc[k].rem; ui.lgRun = null; toast(`Wylogowano z ${brSite(k).host}`); }
// ===== ZAŁOGI ZAKŁADÓW: realistyczna liczba ludzi (3 zmiany 24/7), płaca, morale, rekrutacja, agencja pracy, strajki =====
// [poz. 1, poz. 10] — cała załoga na 3 zmiany; poz. 10 ≈ największe zakłady na świecie
const STAFF = {
  farma: [4, 1500], pole_ziem: [6, 1500], pole_bur: [6, 1500], pole_rzep: [4, 900], sad: [8, 3000], winnica: [8, 2000], chmielnik: [6, 800], pl_baw: [10, 3000], pl_kak: [10, 3000],
  kamien: [12, 400], kop_weg: [80, 2500], kop_rud: [150, 6000], szyb: [25, 5000], szyb_gaz: [15, 1500], kop_krz: [8, 300], kop_mie: [60, 4500], kop_bok: [40, 2500], kop_zlo: [60, 5000],
  las: [8, 1500], pl_kau: [15, 3000], tartak: [12, 600], sklejka: [15, 900], meblarnia: [25, 6000],
  huta: [250, 12000], huta_al: [120, 2000], kablownia: [25, 900], rafineria: [50, 1500], opakow: [15, 800], zabawki: [25, 4000], opony: [80, 5000],
  raf_pal: [120, 3500], nawozy: [60, 1800], farby: [15, 500], leki: [40, 3000], celuloza: [60, 1500], papiernia: [40, 1200], kartonow: [20, 800], drukarnia: [10, 600],
  przedz: [20, 1500], tkalnia: [20, 1500], garbarnia: [15, 1200], szwalnia: [20, 6000], obuwie: [25, 8000], jubiler: [8, 1500], paszarnia: [10, 300], paszarnia2: [10, 300],
  obora: [4, 600], chlewnia: [4, 800], brojlery: [4, 1500], kurnik: [3, 600], ubojnia: [30, 4000], wedliny: [20, 1500], drobiarnia: [30, 4000],
  mlyn: [10, 500], cukrownia: [60, 1200], tlocznia: [10, 300], piekarnia: [15, 2000], mleczarnia: [25, 2500], sokownia: [15, 900], browar: [20, 1500], winiarnia: [8, 500], gorzelnia: [10, 400],
  czekol: [25, 2500], cukiernia: [15, 1200], lodziarnia: [10, 800], fab_chip: [300, 15000], fab_pc: [60, 20000], fab_tel: [100, 60000], fab_tv: [60, 15000],
  fab_agd: [80, 8000], fab_row: [40, 3000], fab_trak: [60, 4000], fab_aut: [200, 15000]
};
const WK_AGK = 1.35, WK_OVER = .5; // agencja: stawka +35% (marża agencji), płacisz tylko za godziny, gdy są potrzebni; nadwyżka liczy się do +50% ludzi
const staffBase = (t, l) => { const [a, b] = STAFF[t] || [10, 1000]; return a * Math.pow(b / a, (Math.min(LVMAX, Math.max(1, l)) - 1) / (LVMAX - 1)); };
const staffNeed = b => Math.max(1, Math.round(staffBase(b.t, b.l) * (.3 + .7 * (b.pw || 1))));
const wkCC = lid => (LOC[lid] && LOC[lid].cc) || 'PL';
const wkExp = cc => minW(cc) * 1.1; // czego oczekuje pracownik fabryki
const wkTgt = b => b.wt != null ? b.wt : staffNeed(b);
function wkFix(b, lid) { if (b.wa == null) b.wa = 0; if (b.wk == null) { b.wk = staffNeed(b); b.ww = minW(wkCC(lid)); b.wm = 70; } if (b.ww == null) b.ww = minW(wkCC(lid)); if (b.wm == null) b.wm = 70; return b; }
const wkR = b => (b.wk + (b.wa || 0)) / staffNeed(b); // etat + agencja (gotowa na wezwanie)
function staffF(b) { // mnożnik produkcji od obsady i morale
  if (b.strike) return 0; const r = wkR(b); if (r <= 0) return 0;
  const base = r >= 1 ? 1 + Math.min(WK_OVER, r - 1) * .3 : Math.pow(r, 1.2);
  return base * (1 + clamp(((b.wm ?? 70) - 70) / 300, -.15, .1));
}
function wkTarget(b, lid) {
  const r = wkR(b), q = b.ww / wkExp(wkCC(lid));
  return clamp(70 + clamp((q - 1) * 80, -50, 25) + (r < 1 ? -(1 - r) * 60 : Math.min(WK_OVER, r - 1) * 30) + (b.mbU && S && S.clock < b.mbU ? b.mb || 0 : 0) - pkPen(lid, b) + wcT(b.wc, b.ww, wkExp(wkCC(lid))), 0, 100);
}
function wkWhy(b, lid) {
  const r = wkR(b), q = b.ww / wkExp(wkCC(lid)), o = [];
  if (r < .98) o.push(`za mało ludzi (${Math.round(r * 100)}%) — pracują za innych`); else if (r > 1.02) o.push(`więcej ludzi (${Math.round(r * 100)}%) — lżejsza praca`);
  if (q < .97) o.push(`płaca ${Math.round((1 - q) * 100)}% poniżej oczekiwań`); else if (q > 1.05) o.push(`dobra płaca (+${Math.round((q - 1) * 100)}%)`);
  if (b.mbU && S && S.clock < b.mbU && b.mb) o.push('docenia Twoją decyzję');
  const pe = pkOf(lid, b); if (pe && pe.need > 0 && pe.eff < pe.need) o.push(!pe.cap ? `🅿️ brak parkingu (${pe.need} na zmianie)${S.clock < (S.pkG || 0) ? ' — jeszcze nie narzekają' : ''}` : !pe.wj ? '🅿️ parking bez wjazdu z ulicy' : `🅿️ za mało miejsc: ${pe.cap}/${pe.need}`);
  if (b.strike) o.push('✊ strajk');
  return o;
}
const wkRate = (b, lid) => Math.max(1, staffNeed(b) * .025) * clamp(Math.pow(b.ww / wkExp(wkCC(lid)), 2), .25, 3) * (b.nw && S && S.clock - b.nw < DAY ? 3 : 1); // ilu ludzi na godzinę
const wkHourCost = b => b.wk * b.ww * (1 + NIGHT_K / 3) / 3; // etat: płatny cały czas; 3 zmiany po 8 h, nocna +25%
const agRate = b => b.ww * WK_AGK; // stawka agencyjna na osobę
const agHourCost = (b, n) => n * agRate(b) * (1 + NIGHT_K / 3) / 3; // agencja: tylko za ludzi faktycznie potrzebnych
function allB(s) { const o = []; for (const lid in s.L) for (const b of s.L[lid].bld) if (B[b.t]) o.push({ lid, b: wkFix(b, lid) }); return o; }
function wkHourly(s) { // płace, rekrutacja, morale, strajki
  if (asleep(s)) return;
  const pay = {}, ulga = (s.hour || 0) < START_H ? .5 : 1; // na starcie gry płace załóg o połowę (jak utrzymanie)
  for (const { lid, b } of allB(s)) {
    const c = curOf(lid), v = wkHourCost(b) * ulga; if (v > 0) pay[c] = (pay[c] || 0) + v; if (B[b.t]) ekAdd(s, b, v, null, 1);
    const tg = wkTgt(b);
    if (b.wk < tg) { b.wkF = (b.wkF || 0) + wkRate(b, lid); const n = Math.min(tg - b.wk, Math.floor(b.wkF)); if (n > 0) { b.wk += n; b.wkF -= n; } }
    else { b.wkF = 0; if (b.wk > tg) b.wk = tg; }
    b.wm = clamp(b.wm + (wkTarget(b, lid) - b.wm) * .03, 0, 100);
    if (b.strike && b.wm >= 45) { b.strike = 0; addNews(s, `🤝 Koniec strajku: ${B[b.t].n} (${LOC[lid].n}) — załoga wraca do pracy`); }
  }
  for (const c in pay) { payC(s, c, pay[c]); fin(s, 'placz', -pay[c]); }
}
function wkDaily(s) { // kto ma dość — odchodzi
  if (asleep(s)) return; let tot = 0; const ls = [];
  for (const { lid, b } of allB(s)) if (b.wm < 40 && b.wk > 0) { const q = Math.min(b.wk, Math.max(1, Math.round(b.wk * (40 - b.wm) / 400))); b.wk -= q; tot += q; ls.push(`${B[b.t].n} −${q}`); }
  let pk = 0; if (s.clock >= (s.pkG || 0)) for (const { lid, b } of allB(s)) { const e = pkOf(lid, b); if (!e || !e.need || b.wk <= 0) continue; const sh = 1 - Math.min(1, e.eff / e.need); // duży brak parkingu: część ludzi szuka pracy bliżej / z parkingiem
    if (sh > .4) { const q = Math.min(b.wk, Math.round(b.wk * sh * .012)); if (q > 0) { b.wk -= q; pk += q; } } }
  if (pk) addNews(s, `🅿️ Przez brak parkingu odeszło ${pk} ${pl(pk, 'osoba', 'osoby', 'osób')} — dobuduj miejsca i wjazd z ulicy`);
  if (tot) addNews(s, `😠 Z zakładów odeszło ${tot} ${pl(tot, 'osoba', 'osoby', 'osób')} (niskie morale): ${ls.slice(0, 4).join(', ')}${ls.length > 4 ? '…' : ''}`);
}
function wkCut(lid, b) { // mniej etatów niż ludzi — zwolnienie od razu (reszta załogi trochę się martwi)
  const tg = wkTgt(b); if (b.wk <= tg) return 0; const n = b.wk - tg; b.wk = tg; b.wkF = 0;
  if (n >= Math.max(2, staffNeed(b) * .05)) b.wm = clamp(b.wm - 3, 0, 100);
  addNews(S, `📉 ${B[b.t].n} (${LOC[lid].n}): zwolniono ${n} ${pl(n, 'osobę', 'osoby', 'osób')} z etatu — zostaje ${tg}`); toast(`Zwolniono ${n} ${pl(n, 'osobę', 'osoby', 'osób')} z etatu`); return n;
}
function wkAgency(lid, b, n) { // agencja pracy: ludzie na wezwanie — przychodzą i są płaceni tylko wtedy, gdy zakład ma co robić
  n = Math.max(0, Math.round(n)); const o = b.wa || 0; b.wa = n; if (n === o) return true;
  addNews(S, `🏢 Agencja pracy — ${B[b.t].n} (${LOC[lid].n}): ${n ? `${n} ${pl(n, 'osoba', 'osoby', 'osób')} na wezwanie, ${mL(agRate(b), lid)}/h tylko za potrzebne godziny` : 'umowa zakończona'}`);
  toast(n ? `Agencja: ${n} ${pl(n, 'osoba', 'osoby', 'osób')} na wezwanie` : 'Agencja: umowa zakończona'); return true;
}
function bldOf(lid, id) { const L = S.L[lid]; return L && L.bld.find(x => x.id == id); }
function wkSheet(lid, id) { // okno załogi zakładu: etat (zawsze) + agencja (na wezwanie)
  const b = bldOf(lid, id), m = $('modal'); if (!b) { m.hidden = true; return; } wkFix(b, lid);
  ui.wkSh = { lid, id: b.id }; keepScroll(m, 'wkS');
  const cc = wkCC(lid), cur = curOf(lid), need = staffNeed(b), tg = wkTgt(b), r = wkR(b), mw = minW(cc), ex = wkExp(cc), t = wkTarget(b, lid), why = wkWhy(b, lid), sf = staffF(b), gap = Math.max(0, tg - b.wk), rt = wkRate(b, lid);
  const wa = b.wa || 0, waU = b.waU || 0, hole = Math.max(0, need - b.wk), fmt = v => Math.round(v).toLocaleString('pl-PL');
  m.innerHTML = `<div class="sheet bzDet wkS"><div class="row"><b class="grow" style="font-size:19px">👷 Załoga — ${B[b.t].n}</b><button class="btn s" data-a="close">Zamknij</button></div>
    <div class="mut small" style="margin:4px 0 10px">${esc(LOC[lid].n)} ${flag(cc)} · poz. ${b.l} · moc ${Math.round((b.pw || 1) * 100)}% · praca 24/7 na 3 zmiany${b.strike ? ' · <b class="neg">✊ STRAJK — zakład stoi</b>' : ''}</div>
    <div class="wkBig q4"><div><b>${fmt(b.wk)}</b><span>na etacie</span></div><div><b class="${wa ? 'sec' : ''}">${fmt(waU)}<small>/${fmt(wa)}</small></b><span>z agencji teraz</span></div><div><b>${fmt(need)}</b><span>potrzeba</span></div><div><b class="${sf < .98 ? 'neg' : sf > 1.01 ? 'pos' : ''}">${Math.round(sf * 100)}%</b><span>możliwa produkcja</span></div></div>
    <div class="wkBar"><i style="width:${Math.min(100, b.wk / need / (1 + WK_OVER) * 100)}%" class="${b.wk / need < .98 ? 'low' : b.wk / need > 1.02 ? 'hi' : ''}"></i>${wa ? `<u style="left:${Math.min(100, b.wk / need / (1 + WK_OVER) * 100)}%;width:${Math.max(0, Math.min(100, r / (1 + WK_OVER) * 100) - Math.min(100, b.wk / need / (1 + WK_OVER) * 100))}%"></u>` : ''}<b style="left:${100 / (1 + WK_OVER)}%"></b></div>
    ${(() => { const e = pkOf(lid, b); return e && e.need ? `<div class="pkLine ${e.eff < e.need ? 'bad' : ''}">🅿️ Parking w kompleksie: ${e.cap}/${e.need} miejsc${e.cap && !e.wj ? ' — brak wjazdu z ulicy' : ''}${e.eff < e.need ? ` · morale −${Math.round(15 * (1 - Math.min(1, e.eff / e.need)))} pkt${S.clock < (S.pkG || 0) ? ` od ${durTxt(S.pkG - S.clock)}` : ''}` : ' ✓'}${b.p != null ? ` <button class="lnk" data-a="pInfo" data-l="${lid}" data-p="${b.p}">działka ›</button>` : ''}</div>` : ''; })()}
    <div class="mut small" style="margin-top:4px">Za mało ludzi — produkcja słabsza i morale spada. Pełna obsada — morale stoi albo rośnie. Więcej ludzi (do +50%) — produkcja do +15% i morale rośnie.</div>
    <h3>Etat — pracują i są płaceni cały czas</h3>
    <div class="row" style="gap:8px"><input type="number" inputmode="numeric" min="0" step="1" data-in="wkT" value="${tg}" style="flex:1"><span class="mut small">${b.wt == null ? 'tyle, ile potrzeba (auto)' : 'ustawione ręcznie'}</span></div>
    <div class="chips">${[['potrzeba', null], ['+10%', 1.1], ['+25%', 1.25], ['+50%', 1.5], ['−25%', .75], ['−50%', .5]].map(([n, k]) => `<button class="${(k == null && b.wt == null) ? 'on' : ''}" data-a="wkTset" data-v="${k == null ? '' : Math.round(need * k)}">${n}${k ? ` · ${Math.round(need * k)}` : ''}</button>`).join('')}</div>
    <div class="mut small" style="margin-top:6px">${gap > 0 ? `🔎 Rekrutacja: brakuje ${gap} ${pl(gap, 'osoby', 'osób', 'osób')} — przychodzi ok. ${rt < 10 ? rt.toFixed(1).replace('.', ',') : Math.round(rt)}/h (wyższa płaca = szybciej), pełny etat za ok. ${durTxt(gap / rt * HOUR)}.` : '✓ Etat zgodny z planem.'} Koszt etatu: <b>${mL(wkHourCost(b), lid)}/h</b> zawsze, też gdy zakład stoi.</div>
    <h3>🏢 Agencja pracy — tylko gdy jest zapotrzebowanie</h3>
    <div class="mut small" style="margin-bottom:6px">Ludzie z agencji są na wezwanie: przychodzą i dostają płacę tylko wtedy, gdy zakład ma co robić, a etatowych brakuje. Gdy produkcja stoi albo zwalnia — nie płacisz. Stawka ${mL(agRate(b), lid)}/h za osobę (+${Math.round((WK_AGK - 1) * 100)}% dla agencji).</div>
    <div class="row" style="gap:8px"><input type="number" inputmode="numeric" min="0" step="1" data-in="wkA" value="${wa}" style="flex:1"><span class="mut small">osób w umowie</span></div>
    <div class="chips">${[['brak', 0], [`uzupełnij braki · ${hole}`, hole], [`+10% · ${Math.round(need * .1)}`, Math.round(need * .1)], [`+25% · ${Math.round(need * .25)}`, Math.round(need * .25)], [`+50% · ${Math.round(need * .5)}`, Math.round(need * .5)]].map(([n, v]) => `<button class="${wa === v ? 'on' : ''}" data-a="wkAg" data-v="${v}">${n}</button>`).join('')}</div>
    <div class="mut small" style="margin-top:6px">${wa ? `Teraz pracuje ${fmt(waU)} z ${fmt(wa)} — koszt teraz <b>${mL(agHourCost(b, waU), lid)}/h</b> (najwyżej ${mL(agHourCost(b, wa), lid)}/h).` : 'Bez agencji — w szczycie produkcji pracują tylko etatowi.'}</div>
    <h3>Płaca (na osobę)</h3>
    <div class="row" style="gap:8px"><input type="number" inputmode="decimal" step="0.1" min="${(mw * rate(cur)).toFixed(2)}" value="${(b.ww * rate(cur)).toFixed(2)}" data-in="wkW" style="flex:1"><span class="mut small">${cur}/h</span></div>
    <div class="chips">${[['minimalna', mw], ['rynkowa', ex], ['+10%', ex * 1.1], ['+25%', ex * 1.25]].map(([n, v]) => `<button data-a="wkWset" data-v="${v}">${n} · ${mL(v, lid)}</button>`).join('')}</div>
    <div class="mut small" style="margin-top:4px">Oczekują ok. ${mL(ex, lid)}/h · minimalna (${flag(cc)} ${esc(cName(cc))}) ${mL(mw, lid)}/h · noc +25% · etat ${mL(wkHourCost(b) * 24, lid)} na dobę (1 osoba: zmiana 8 h ≈ ${mL(b.ww * 8 * (1 + NIGHT_K / 3), lid)})</div>
    <h3>Morale załogi</h3>
    <div class="row" style="gap:10px"><div class="mbar grow" style="margin:0"><i style="width:${b.wm}%"></i><b style="left:${t}%"></b></div><b class="mor ${b.wm < 30 ? 'bad' : b.wm < 50 ? 'mid' : ''}">${mIc(b.wm)} ${Math.round(b.wm)}%</b></div>
    <div class="mut small" style="margin-top:4px">${why.length ? why.join(' · ') : 'zadowoleni'}${Math.abs(t - b.wm) > 3 ? ` — ${t > b.wm ? 'rośnie' : 'spada'} do ${Math.round(t)}%` : ''}${b.wm < 40 ? ' · <span class="neg">ludzie odchodzą</span>' : ''}${b.wm < 25 && !b.strike ? ' · <span class="neg">grozi strajk!</span>' : ''}</div>
    <button class="btn" style="width:100%;margin-top:14px" data-a="toKadry" data-v="zak">🪪 Wszystkie zakłady — kadry.xyx</button></div>`;
}
function wkRow({ lid, b }) {
  const need = staffNeed(b), r = b.wk / need, sf = staffF(b);
  return `<div class="ktC kpR" data-a="wkOpen" data-l="${lid}" data-id="${b.id}" role="button" tabindex="0"><span class="av">🏭<i class="dot ${b.strike ? 'ot' : r < .9 ? 'res' : 'on'}"></i></span>
    <div class="grow"><b>${B[b.t].n} <span class="mut small">poz. ${b.l}</span></b><small>${esc(LOC[lid].n)} · 👷 ${b.wk.toLocaleString('pl-PL')}${b.wa ? ` + 🏢 ${b.wa}` : ''}/${need.toLocaleString('pl-PL')}${b.wk < wkTgt(b) ? ' · 🔎 rekrutacja' : ''}${b.strike ? ' · <span class="neg">✊ strajk</span>' : ''}</small>
      <div class="wkBar s"><i style="width:${Math.min(100, r / (1 + WK_OVER) * 100)}%" class="${r < .98 ? 'low' : r > 1.02 ? 'hi' : ''}"></i><b style="left:${100 / (1 + WK_OVER)}%"></b></div></div>
    <div class="ktP"><b>${Math.round(sf * 100)}%<span class="ktU"> prod.</span></b><small class="${b.wm < 30 ? 'neg' : b.wm < 50 ? 'yel' : 'pos'}">${mIc(b.wm)} ${Math.round(b.wm)}%</small><small>${mL(b.ww, lid)}/h</small></div></div>`;
}
function wkList() {
  const all = allB(S); if (!all.length) return '<div class="bzEmpty"><b>Nie masz jeszcze zakładów</b></div>';
  const tot = all.reduce((a, x) => a + x.b.wk + (x.b.wa || 0), 0), need = all.reduce((a, x) => a + staffNeed(x.b), 0), cost = all.reduce((a, x) => a + wkHourCost(x.b), 0), low = all.filter(x => x.b.wk < staffNeed(x.b) * .98).length, st = all.filter(x => x.b.strike).length;
  const so = ui.wkS || 'low', it = all.slice().sort(so === 'mor' ? (a, b) => a.b.wm - b.b.wm : so === 'size' ? (a, b) => b.b.wk - a.b.wk : (a, b) => a.b.wk / staffNeed(a.b) - b.b.wk / staffNeed(b.b));
  return `<div class="kpSt">${[[tot.toLocaleString('pl-PL'), 'ludzi (etat + agencja)'], [need.toLocaleString('pl-PL'), 'potrzeba'], [low, 'zakładów z brakami', low ? 'neg' : ''], [st ? `✊ ${st}` : '0', 'strajki', st ? 'neg' : ''], [mH(cost * 24), 'płace na dobę']].slice(0, 4).map(([v, l, c]) => `<div><b class="${c || ''}">${v}</b><span>${l}</span></div>`).join('')}</div>
    <div class="mut small" style="margin:-4px 0 8px">Etaty: ${mH(cost * 24)} na dobę (płatne zawsze) · agencja teraz ${mH(all.reduce((a, x) => a + agHourCost(x.b, x.b.waU || 0), 0))}/h (tylko przy zapotrzebowaniu). Każdy zakład pracuje 24/7 na 3 zmiany — liczba ludzi to cała załoga.</div>
    <div class="bzBar"><b>${all.length} ${pl(all.length, 'zakład', 'zakłady', 'zakładów')}</b><select data-in="wkS" aria-label="Sortuj">${[['low', 'Największe braki'], ['mor', 'Najniższe morale'], ['size', 'Największa załoga']].map(([k, n]) => `<option value="${k}" ${k === so ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
    <div class="ktL">${it.map(wkRow).join('')}</div>`;
}
// ----- wiadomości od załóg zakładów (związek zawodowy, strajki) -----
const r5 = v => Math.max(5, Math.round(v / 5) * 5);
function msgCondB(s, lid, b) {
  const r = wkR(b), q = b.ww / wkExp(wkCC(lid)), L = b.mT || {}, ok = t => !(L[t] > s.clock);
  if (b.strike) return ok('zstrike') ? 'zstrike' : null;
  if (ok('zstaff') && r < .85) return 'zstaff';
  { const pe = pkOf(lid, b); if (ok('zpark') && pe && pe.need > 0 && pe.eff < pe.need * .9 && s.clock >= (s.pkG || 0)) return 'zpark'; }
  if (ok('zraise') && (q < .97 || (b.wm < 55 && q < 1.08 && Math.random() < .3))) return 'zraise';
  if (ok('zthx') && b.wm >= 85 && Math.random() < .1) return 'zthx';
  return null;
}
function msgMakeB(s, lid, b, t) {
  const ex = wkExp(wkCC(lid)), need = staffNeed(b), gap = Math.max(0, need - b.wk - (b.wa || 0)), W = v => `${mL(v, lid)}/h`, m = { id: s.nid++, lid, bid: b.id, t, at: s.clock, st: 'new', p: {} };
  if (t === 'zstrike') { const pct = clamp(r5((ex * 1.15 / b.ww - 1) * 100), 10, 40); m.p = { pct };
    m.txt = `Związek zawodowy: ogłaszamy strajk, zakład stoi. Żądamy podwyżki o ${pct}% (do ${W(b.ww * (1 + pct / 100))})${gap ? ` i zatrudnienia brakujących ${gap} ${pl(gap, 'osoby', 'osób', 'osób')}` : ''}. Do tego czasu nie wracamy do pracy.`; }
  else if (t === 'zraise') { const pct = b.ww / ex < .9 ? 10 : 5; m.p = { pct };
    m.txt = rPick([`Związek zawodowy: płacicie ${W(b.ww)}, a w okolicy płacą ok. ${W(ex)}. Prosimy o podwyżkę o ${pct}% (do ${W(b.ww * (1 + pct / 100))}).`, `Załoga prosi o podwyżkę o ${pct}%. Ceny rosną, a od dawna nie było zmian w płacach.`]); }
  else if (t === 'zpark') { const pe = pkOf(lid, b) || { need: 0, cap: 0, wj: 0 }; m.p = { need: pe.need, cap: pe.cap };
    m.txt = !pe.cap ? rPick([`Nie mamy gdzie zaparkować! Na zmianie jest nas ${pe.need}, a parkingu nie ma wcale. Stoimy na trawie i na poboczu, sypią się mandaty i spóźnienia.`, `Codziennie szukamy miejsca do parkowania po pół godziny. ${pe.need} ${pl(pe.need, 'osoba', 'osoby', 'osób')} na zmianie — zbudujcie parking dla pracowników!`])
      : !pe.wj ? `Parking jest, ale nie ma do niego wjazdu z ulicy — nie da się na niego wjechać. Zróbcie wjazd!`
      : `Za mało miejsc na parkingu: ${pe.cap} miejsc, a na zmianie jest nas ${pe.need}. Reszta parkuje gdzie popadnie.`; }
  else if (t === 'zstaff') { m.p = { gap }; m.txt = `Brakuje nas ${gap} ${pl(gap, 'osoby', 'osób', 'osób')} (${b.wk}/${need}). Pracujemy za innych i jesteśmy zmęczeni — zatrudnijcie ludzi!`; }
  else m.txt = rPick(['Załoga dziękuje — dobre warunki i dobra atmosfera 👍', 'Dzięki za pełną obsadę i uczciwą płacę. Robota idzie jak trzeba!']);
  return m;
}
function msgGenB(s) {
  if (asleep(s)) return;
  for (const { lid, b } of allB(s)) {
    if (!b.strike && b.wm < 25 && Math.random() < .08) { b.strike = 1; addNews(s, `✊ Strajk: ${B[b.t].n} (${LOC[lid].n}) stoi — załoga ma dość (morale ${Math.round(b.wm)}%). Odpowiedz w kadry.xyx`); (b.mT = b.mT || {}).zstrike = 0; }
    if (msgNew(s) >= 20 || s.msgs.some(m => m.bid === b.id && m.lid === lid && m.st === 'new')) continue;
    if (!b.strike && (b.mNext > s.clock || Math.random() > .015)) continue;
    const t = msgCondB(s, lid, b), m = t && msgMakeB(s, lid, b, t); if (!m) continue;
    s.msgs.push(m); b.mNext = s.clock + DAY; (b.mT = b.mT || {})[t] = s.clock + (t === 'zstrike' ? 12 * HOUR : 3 * DAY);
    if (t !== 'zstrike') addNews(s, `✉️ Załoga ${B[b.t].n} (${LOC[lid].n}): ${MSGT[t].s.toLowerCase()} — odpowiedz w kadry.xyx`);
  }
}
function msgOptsB(m, b) {
  const W = v => `${mL(v, m.lid)}/h`;
  switch (m.t) {
    case 'zstrike': return [['ok', `Spełnij: +${m.p.pct}%${m.p.pct ? ` (${W(b.ww * (1 + m.p.pct / 100))})` : ''}`, 'p'], ['half', `Negocjuj: +${m.p.pct / 2}%`], ['no', 'Odmów']];
    case 'zraise': return [['ok', `Zgoda: +${m.p.pct}%`, 'p'], ['half', `+${m.p.pct / 2}%`], ['no', 'Odmów']];
    case 'zstaff': { const g = Math.max(0, staffNeed(b) - b.wk - (b.wa || 0)); return [['ag', `Agencja: +${g} na wezwanie`, 'p'], ['ok', 'Ruszamy z rekrutacją'], ['no', 'Odmów']]; }
    case 'zthx': return [['ok', 'Odpisz: dziękuję!', 'p']];
    case 'zpark': return [['go', 'Zbudujemy — pokaż działkę', 'p'], ['no', 'Niech dojeżdżają autobusem']];
  }
  return [];
}
function msgAnsB(m, k) {
  const b = bldOf(m.lid, m.bid); if (!b) { m.st = 'exp'; m.dm = 0; m.rt = S.clock; return; }
  let dm = 0, r = '', mb = 0, mbD = 0;
  switch (m.t + ':' + k) {
    case 'zstrike:ok': b.ww *= 1 + m.p.pct / 100; b.strike = 0; if (b.wt != null && b.wt < staffNeed(b)) b.wt = null; dm = 15; mb = 6; mbD = 3; r = `Podwyżka +${m.p.pct}% — koniec strajku`; break;
    case 'zstrike:half': b.ww *= 1 + m.p.pct / 200; if (Math.random() < .5) { b.strike = 0; dm = 5; r = `Porozumienie: +${m.p.pct / 2}% — koniec strajku`; } else { dm = -3; r = `+${m.p.pct / 2}% to za mało — strajk trwa`; } break;
    case 'zraise:ok': b.ww *= 1 + m.p.pct / 100; dm = 8; mb = 4; mbD = 2; r = `Podwyżka +${m.p.pct}% (${mL(b.ww, m.lid)}/h)`; break;
    case 'zraise:half': b.ww *= 1 + m.p.pct / 200; dm = 3; r = `Podwyżka +${m.p.pct / 2}% (${mL(b.ww, m.lid)}/h)`; break;
    case 'zstaff:ag': { const g = Math.max(0, staffNeed(b) - b.wk - (b.wa || 0)); wkAgency(m.lid, b, (b.wa || 0) + g); dm = 6; r = `Agencja: +${g} ${pl(g, 'osoba', 'osoby', 'osób')} na wezwanie`; break; }
    case 'zstaff:ok': if (b.wt != null && b.wt < staffNeed(b)) b.wt = null; dm = 2; r = 'Rekrutacja do pełnej obsady'; break;
    case 'zthx:ok': dm = 2; r = 'Odpisano'; break;
    case 'zpark:go': dm = 2; mb = 3; mbD = 2; r = 'Obiecano parking'; setTimeout(() => { const L = S.L[m.lid]; if (L && b.p != null) { $('modal').hidden = false; ui.bl = m.lid; plotSheet(m.lid, b.p); } }, 300); break;
    default: if (k !== 'no') return; dm = ({ zstrike: -5, zraise: -6, zstaff: -5, zpark: -5 })[m.t] || -3; r = m.t === 'zstrike' ? 'Odmowa — strajk trwa' : 'Odmowa';
  }
  b.wm = clamp(b.wm + dm, 0, 100); if (mb) { b.mb = mb; b.mbU = S.clock + mbD * DAY; }
  m.st = dm >= 0 ? 'ok' : 'no'; m.dm = dm; m.r = r; m.rt = S.clock;
  toast(`Załoga ${B[b.t].n}: morale ${dm >= 0 ? '+' : ''}${dm}`);
}
// ----- wiadomości od pracowników (kadry.xyx › Wiadomości): prośby, odpowiedź zmienia morale -----
const onLeave = d => !!(d.off && S && S.clock < d.off);
const MSGT = {
  raise: { ic: '💰', s: 'Prośba o podwyżkę' }, short: { ic: '⏱️', s: 'Za długa zmiana' }, night: { ic: '🌙', s: 'Chcę jeździć w dzień' },
  ot: { ic: '🕐', s: 'Za dużo nadgodzin' }, leave: { ic: '🏖️', s: 'Prośba o urlop' }, tir: { ic: '🚛', s: 'Chcę jeździć TIR-em' },
  idle: { ic: '🪑', s: 'Chcę wrócić za kierownicę' }, thx: { ic: '👍', s: 'Podziękowanie' },
  zstrike: { ic: '✊', s: 'Strajk — żądania związku' }, zraise: { ic: '💰', s: 'Związek żąda podwyżki' }, zstaff: { ic: '👷', s: 'Za mało ludzi' }, zpark: { ic: '🅿️', s: 'Brak miejsc parkingowych' }, zthx: { ic: '👍', s: 'Podziękowanie załogi' }
};
const pick = a => a[Math.floor(Math.random() * a.length)];
const msgNew = s => (s.msgs || []).filter(m => m.st === 'new').length;
function msgCond(s, d) { // czego pracownik chce — od najważniejszego
  const u = s.veh.find(v => v.id === d.vid), q = d.w / drvExp(d), L = d.mT || {}, ok = t => !(L[t] > s.clock);
  if (ok('short') && shLen(d.sh) > 8) return 'short';
  if (ok('raise') && (q < .97 || (d.m < 55 && q < 1.05 && Math.random() < .3))) return 'raise';
  if (ok('ot') && Math.max(d.otD || 0, d.otY || 0) >= 3) return 'ot';
  if (ok('night') && u && !d.rot && nightH(d.sh) >= 4 && d.m < 80 && Math.random() < .5) return 'night';
  if (ok('idle') && !u && d.resT && s.clock - d.resT > DAY) return 'idle';
  if (ok('tir') && u && katOf(d) === 'CE' && VKAT[u.k] !== 'CE' && s.veh.some(v => VKAT[v.k] === 'CE' && drvsOf(s, v).length < DRV_MAX)) return 'tir';
  if (ok('leave') && !onLeave(d) && (d.hW || 0) - (d.lvH || 0) >= 160) return 'leave';
  if (ok('thx') && d.m >= 85 && Math.random() < .15) return 'thx';
  return null;
}
function msgMake(s, d, t) {
  const u = s.veh.find(v => v.id === d.vid), lid = drvLid(d), cur = curOfCC(d.cc), r = rate(cur), m = { id: s.nid++, did: d.id, t, at: s.clock, st: 'new', p: {} };
  const W = v => `${mL(v, lid)}/h`;
  if (t === 'raise') { const ask = Math.ceil(Math.max(drvExp(d), d.w * 1.06) * r * 2) / 2 / r; m.p = { ask, mid: (d.w + ask) / 2 };
    m.txt = d.w / drvExp(d) < .97 ? rPick([`Szefie, zarabiam ${W(d.w)}, a z moim doświadczeniem (${yrTxt(d)}) inne firmy płacą ok. ${W(drvExp(d))}. Czy mogę dostać ${W(ask)}?`, `Dzień dobry, chciałbym porozmawiać o płacy. Za ${W(d.w)} ciężko wyżyć. Proszę o podwyżkę do ${W(ask)}.`])
      : `Jeżdżę u Pana od dnia ${hireDay(d)} i robię swoje. Czy mógłbym dostać ${W(ask)}? Byłbym bardziej zmotywowany.`; }
  else if (t === 'short') { m.p = { sh: [d.sh[0], (d.sh[0] + 8) % 24] }; m.txt = `Pracuję ${shLen(d.sh)} h dziennie (${shTxt(d.sh)}). To za dużo — proszę o normalną zmianę 8 h: ${shTxt(m.p.sh)}.`; }
  else if (t === 'night') { const os = drvsOf(s, u).filter(x => x !== d), fr = [[6, 14], [14, 22]].find(x => !os.some(o => onSh(o, x[0] + .5)));
    const sw = fr ? null : os.find(o => nightH(o.sh) < 4); if (!fr && !sw) return null;
    m.p = { sh: fr ? [...fr] : [...sw.sh], swap: sw ? sw.id : null };
    m.txt = `Od dawna jeżdżę na nocki (${shTxt(d.sh)}). Brakuje mi rodziny i snu — czy mogę przejść na ${shTxt(m.p.sh)}?${sw ? ` Mogę się zamienić z ${sw.n}.` : ''}`; }
  else if (t === 'ot') { m.p = { bonus: Math.round(d.w * 8 * r) / r }; m.txt = rPick([`Wczoraj miałem ${Math.max(d.otD || 0, d.otY || 0)} h nadgodzin. Jestem zmęczony, a po zmianie jeszcze muszę wracać do bazy.`, `Szefie, ciągle zostaję po godzinach. Może da się lepiej planować kursy?`]); }
  else if (t === 'leave') { m.p = { days: 2 }; m.txt = `Pracuję bez przerwy od ${Math.round(((d.hW || 0) - (d.lvH || 0)) / 8)} zmian. Chciałbym ${m.p.days} dni urlopu, żeby odpocząć.`; }
  else if (t === 'tir') { const v = s.veh.filter(x => VKAT[x.k] === 'CE' && drvsOf(s, x).length < DRV_MAX).sort((a, b) => km(a.home, lid) - km(b.home, lid))[0]; if (!v) return null;
    m.p = { vid: v.id }; m.txt = `Mam prawo jazdy C+E, a jeżdżę ${uName(u, false)}. Chętnie przesiądę się na ${uName(v, false)} — tam jest wolne miejsce.`; }
  else if (t === 'idle') m.txt = `Od ${durTxt(s.clock - d.resT)} siedzę w rezerwie. Chcę normalnie jeździć — przydzieli mi Pan auto?`;
  else if (t === 'thx') m.txt = rPick(['Dzięki szefie, dobrze mi się u Pana pracuje! 👍', 'Dziękuję za dobre warunki. Polecę firmę znajomym 🙂', 'Fajna ekipa i dobre auta. Dzięki!']);
  return m;
}
function msgGen(s) { // co godzinę: nowe wiadomości, przeterminowane, powroty z urlopu
  s.msgs = s.msgs || [];
  for (const d of s.drv || []) {
    if (d.vid == null && !d.resT) d.resT = s.clock; if (d.vid != null) d.resT = 0;
    if (d.off && s.clock >= d.off) { d.off = 0; addNews(s, `🏖️ ${d.n} wrócił z urlopu`); }
  }
  for (const m of s.msgs) if (m.st === 'new' && m.t !== 'zstrike' && s.clock - m.at > 2 * DAY) { m.st = 'exp'; m.dm = -4; m.rt = s.clock; if (m.bid != null) { const b = bldOf(m.lid, m.bid); if (b) b.wm = clamp(b.wm - 4, 0, 100); } else { const d = (s.drv || []).find(x => x.id === m.did); if (d) d.m = clamp(d.m - 4, 0, 100); } }
  for (const m of s.msgs) if (m.st === 'new' && m.t === 'zstrike') { const b = bldOf(m.lid, m.bid); if (!b || !b.strike) { m.st = 'ok'; m.dm = 0; m.r = 'Strajk się skończył'; m.rt = s.clock; } }
  msgGenB(s);
  if (msgNew(s) < 15) for (const d of s.drv || []) {
    if (d.mNext > s.clock || s.msgs.some(m => m.did === d.id && m.bid == null && m.st === 'new') || Math.random() > .03) continue;
    const t = msgCond(s, d), m = t && msgMake(s, d, t); if (!m) continue;
    s.msgs.push(m); d.mNext = s.clock + DAY; (d.mT = d.mT || {})[t] = s.clock + 3 * DAY;
    addNews(s, `✉️ ${d.n}: ${MSGT[t].s.toLowerCase()} — odpowiedz w kadry.xyx`);
    if (msgNew(s) >= 15) break;
  }
  s.msgs = s.msgs.filter(m => m.st === 'new' || s.clock - (m.rt || m.at) < 3 * DAY).slice(-80);
}
function msgOpts(m, d) {
  const lid = drvLid(d), W = v => `${mL(v, lid)}/h`, v = m.p.vid != null && S.veh.find(x => x.id === m.p.vid);
  switch (m.t) {
    case 'raise': return [['ok', `Zgoda: ${W(m.p.ask)}`, 'p'], ['half', `Połowa: ${W(m.p.mid)}`], ['no', 'Odmów']];
    case 'short': return [['ok', `Skróć: ${shTxt(m.p.sh)}`, 'p'], ['pay', 'Zostaw, +15% płacy'], ['no', 'Odmów']];
    case 'night': return [['ok', `Przenieś: ${shTxt(m.p.sh)}`, 'p'], ['pay', 'Zostaw, dodatek +10%'], ['no', 'Odmów']];
    case 'ot': return [['bonus', `Premia ${mL(m.p.bonus, lid)}`, 'p'], ['ok', 'Obiecaj poprawę'], ['no', 'Zignoruj']];
    case 'leave': return [['ok', `Daj ${m.p.days} dni urlopu`, 'p'], ['no', 'Odmów']];
    case 'tir': return [['ok', `Przenieś na ${v ? uName(v, false) : 'TIR'}`, 'p'], ['no', 'Odmów']];
    case 'idle': return [['ok', 'Przydziel auto', 'p'], ['no', 'Odmów']];
    case 'thx': return [['ok', 'Odpisz: dziękuję!', 'p']];
  }
  return [];
}
function msgAns(id, k) {
  const m0 = (S.msgs || []).find(x => x.id == id); if (m0 && m0.st === 'new' && m0.bid != null) { msgAnsB(m0, k); return; }
  const m = m0, d = m && (S.drv || []).find(x => x.id === m.did); if (!m || m.st !== 'new') return;
  if (!d) { m.st = 'exp'; m.dm = 0; m.rt = S.clock; return; }
  const cur = curOfCC(d.cc), lid = drvLid(d); let dm = 0, r = '', mb = 0, mbD = 0;
  switch (m.t + ':' + k) {
    case 'raise:ok': d.w = Math.max(d.w, m.p.ask); dm = 8; mb = 4; mbD = 2; r = `Podwyżka do ${mL(d.w, lid)}/h`; break;
    case 'raise:half': d.w = Math.max(d.w, m.p.mid); dm = 3; r = `Podwyżka do ${mL(d.w, lid)}/h`; break;
    case 'short:ok': d.sh = [...m.p.sh]; dm = 6; r = `Zmiana skrócona: ${shTxt(d.sh)}`; break;
    case 'short:pay': d.w *= 1.15; dm = 3; r = `+15% płacy (${mL(d.w, lid)}/h)`; break;
    case 'night:ok': { const o = m.p.swap != null && (S.drv || []).find(x => x.id === m.p.swap && x.vid === d.vid); if (m.p.swap != null && !o) { toast('Zamiana już nieaktualna'); return; }
      if (o) { o.sh = [...d.sh]; o.m = clamp(o.m - 3, 0, 100); } d.sh = [...m.p.sh]; dm = 7; mb = 3; mbD = 2; r = `Przeniesiony na ${shTxt(d.sh)}${o ? ` (zamiana z ${o.n})` : ''}`; break; }
    case 'night:pay': d.w *= 1.10; dm = 4; r = `Dodatek +10% (${mL(d.w, lid)}/h)`; break;
    case 'ot:bonus': if (!canC(S, cur, m.p.bonus)) { toast(`Za mało ${cur} na premię`); return; } payC(S, cur, m.p.bonus); fin(S, 'plac', -m.p.bonus); d.paidT = (d.paidT || 0) + m.p.bonus; dm = 7; mb = 5; mbD = 2; r = `Premia ${mL(m.p.bonus, lid)}`; break;
    case 'ot:ok': dm = 2; r = 'Obiecano poprawę'; break;
    case 'leave:ok': d.off = S.clock + m.p.days * DAY; d.lvH = d.hW || 0; dm = 10; mb = 6; mbD = 4; r = `Urlop ${m.p.days} dni (płatny)`; break;
    case 'tir:ok': { const v = S.veh.find(x => x.id === m.p.vid), e = v ? drvAssign(S, d, v) : 'Tego auta już nie ma'; if (e) { toast(e); return; } dm = 6; r = `Przeniesiony na ${uName(v, false)}`; break; }
    case 'idle:ok': { const v = S.veh.filter(x => katOk(d, x) && drvsOf(S, x).length < DRV_MAX).sort((a, b) => drvsOf(S, a).length - drvsOf(S, b).length || km(a.home, drvLid(d)) - km(b.home, drvLid(d)))[0];
      if (!v) { toast('Nie masz wolnego miejsca w autach z jego kategorią'); return; } const ns = nextSh(S, v); drvAssign(S, d, v); d.sh = ns; dm = 6; r = `Przydzielony: ${uName(v, false)}, ${shTxt(ns)}`; break; }
    case 'thx:ok': dm = 2; r = 'Odpisano'; break;
    default: if (k !== 'no') return; dm = ({ raise: -6, short: -6, night: -5, ot: -4, leave: -7, tir: -3, idle: -4 })[m.t] || -3; r = m.t === 'ot' ? 'Zignorowano' : 'Odmowa';
  }
  d.m = clamp(d.m + dm, 0, 100); if (mb) { d.mb = mb; d.mbU = S.clock + mbD * DAY; }
  m.st = dm >= 0 ? 'ok' : 'no'; m.dm = dm; m.r = r; m.rt = S.clock;
  const u = S.veh.find(v => v.id === d.vid); if (u && u.st === 'idle' && u.r) routeNext(S, u, false);
  toast(`${d.n}: morale ${dm >= 0 ? '+' : ''}${dm}`);
}
function msgCard(m) {
  if (m.bid != null) { const b = bldOf(m.lid, m.bid), T = MSGT[m.t] || { ic: '✉️', s: 'Wiadomość' }, nm = b ? `Załoga — ${B[b.t].n}` : 'Załoga (zakład sprzedany)';
    return `<div class="msgC ${m.st} ${m.t === 'zstrike' && m.st === 'new' ? 'strike' : ''}"><div class="row msgH"><span class="av" ${b ? `data-a="wkOpen" data-l="${m.lid}" data-id="${b.id}" role="button"` : ''}>🏭</span><div class="grow"><b>${esc(nm)}</b><small>${esc(LOC[m.lid] ? LOC[m.lid].n : '')}${b ? ` · 👷 ${b.wk}/${staffNeed(b)} · ${mIc(b.wm)} ${Math.round(b.wm)}%` : ''} · ${durTxt(Math.max(0, S.clock - m.at))} temu</small></div><span class="msgI">${T.ic}</span></div>
      <div class="msgS">${T.s}</div><div class="msgB">„${esc(m.txt || '')}”</div>
      ${m.st === 'new' && b ? `<div class="msgO">${msgOptsB(m, b).map(([k, l, c]) => `<button class="btn s ${c || ''}" data-a="msgAns" data-id="${m.id}" data-v="${k}">${l}</button>`).join('')}</div><div class="mut small">${m.t === 'zstrike' ? 'Zakład stoi, dopóki się nie dogadacie (albo morale nie wzrośnie do 45%).' : `Bez odpowiedzi jeszcze ${durTxt(Math.max(0, 2 * DAY - (S.clock - m.at)))} — potem morale spadnie`}</div>`
        : `<div class="msgR ${m.dm >= 0 ? 'pos' : 'neg'}">${m.st === 'exp' ? '⌛ Bez odpowiedzi' : `↩︎ ${esc(m.r || '')}`} · morale ${m.dm >= 0 ? '+' : ''}${m.dm || 0}</div>`}</div>`; }
  const d = (S.drv || []).find(x => x.id === m.did), T = MSGT[m.t] || { ic: '✉️', s: 'Wiadomość' }, u = d && S.veh.find(v => v.id === d.vid);
  const nm = d ? d.n : 'Były pracownik', left = 2 * DAY - (S.clock - m.at);
  return `<div class="msgC ${m.st}"><div class="row msgH"><span class="av" ${d ? `data-a="kpOpen" data-id="${d.id}" role="button"` : ''}>${esc(nm.slice(0, 1))}</span><div class="grow"><b>${esc(nm)}</b><small>${u ? `${uIc(u, false)} ${uName(u, false)}` : d ? '🪑 rezerwa' : ''}${d ? ` · ${mIc(d.m)} ${Math.round(d.m)}%` : ''} · ${durTxt(Math.max(0, S.clock - m.at))} temu</small></div><span class="msgI">${T.ic}</span></div>
    <div class="msgS">${T.s}</div><div class="msgB">„${esc(m.txt || '')}”</div>
    ${m.st === 'new' ? `<div class="msgO">${msgOpts(m, d || {}).map(([k, l, c]) => `<button class="btn s ${c || ''}" data-a="msgAns" data-id="${m.id}" data-v="${k}">${l}</button>`).join('')}</div><div class="mut small">Bez odpowiedzi jeszcze ${durTxt(Math.max(0, left))} — potem morale spadnie</div>`
      : `<div class="msgR ${m.dm >= 0 ? 'pos' : 'neg'}">${m.st === 'exp' ? '⌛ Bez odpowiedzi' : `↩︎ ${esc(m.r || '')}`} · morale ${m.dm >= 0 ? '+' : ''}${m.dm || 0}</div>`}</div>`;
}
function msgList() {
  const ms = (S.msgs || []).slice().reverse(), nw = ms.filter(m => m.st === 'new'), old = ms.filter(m => m.st !== 'new');
  if (!ms.length) return `<div class="bzEmpty"><b>Brak wiadomości</b><span class="mut small">Kierowcy i załogi zakładów piszą, gdy coś im nie pasuje: płaca, długa zmiana, nocki, nadgodziny, urlop, braki ludzi. Dobra odpowiedź podnosi morale, odmowa i brak odpowiedzi — obniżają.</span></div>`;
  return `${nw.length ? `<div class="kpGs">✉️ Nowe (${nw.length})</div>${nw.map(msgCard).join('')}` : '<div class="mut small" style="margin:4px 0 10px">Brak nowych wiadomości 👍</div>'}${old.length ? `<div class="kpGs">Odpowiedziane</div>${old.map(msgCard).join('')}` : ''}`;
}
// ===== kadry.xyx — PANEL PRACOWNIKA (strona w przeglądarce) =====
const KPCAT = [['all', 'Kierowcy', '👥'], ['msg', 'Wiadomości', '✉️'], ['zak', 'Zakłady', '🏭'], ['on', 'W pracy', '🟢'], ['ot', 'Nadgodziny', '🕐'], ['res', 'Rezerwa', '🪑'], ['low', 'Niskie morale', '😟'], ['graf', 'Grafik zmian', '📅']];
const kpMail = () => `${slug(S.ceo || 'prezes').replace(/-/g, '.') || 'prezes'}@${slug(S.name || 'firma').replace(/-/g, '') || 'firma'}.xyx`;
function drvStat(d) { // co teraz robi pracownik
  const u = S.veh.find(v => v.id === d.vid), h = clockH(S), on = onSh(d, h);
  if (onLeave(d)) return { k: 'lv', ic: '🏖️', t: `urlop — wraca za ${durTxt(d.off - S.clock)}` };
  if (!u) return on ? { k: 'res', ic: '🪑', t: 'w rezerwie — płatna zmiana' } : { k: 'res', ic: '🪑', t: 'rezerwa' };
  if (on) return u.st !== 'idle' ? { k: 'run', ic: '🟢', t: 'w trasie' } : { k: 'on', ic: '🟢', t: u.wait ? `na zmianie — ${u.wait}` : 'na zmianie — czeka na kurs' };
  if (otNow(S, u) && drvLast(S, u) === d) return { k: 'ot', ic: '🕐', t: 'nadgodziny — wraca do bazy' };
  const inH = ((d.sh[0] - h) + 24) % 24;
  return { k: 'off', ic: '💤', t: `poza zmianą — zaczyna za ${durTxt(inH * HOUR)}` };
}
function vehLine(u) {
  if (!u) return '';
  if (u.st !== 'idle') { const t = gNow(), ph = t < u.tD ? 'załadunek' : t < u.tA ? 'w drodze' : u.job === 'pick' ? 'odbiór towaru' : u.job === 'home' ? 'wraca do garażu' : 'rozładunek'; return `${ph} · ${LOC[u.from] ? LOC[u.from].n : '?'} → ${LOC[u.to] ? LOC[u.to].n : '?'} · ${durTxt(Math.max(0, u.t1 - t))} do celu`; }
  return `${u.wait ? u.wait : 'wolny'} · ${LOC[u.at] ? LOC[u.at].n : '?'}`;
}
const hireDay = d => Math.max(1, Math.floor(((S.hour || 0) - Math.max(0, (S.clock - (d.t0 || S.clock)) / HOUR)) / 24) + 1);
function kpList() {
  const cat = ui.kpC || 'all', q = (ui.kpQ || '').trim().toLowerCase();
  let it = (S.drv || []).map(d => ({ d, s: drvStat(d), u: S.veh.find(v => v.id === d.vid) }));
  if (cat === 'on') it = it.filter(x => x.s.k === 'run' || x.s.k === 'on'); else if (cat === 'ot') it = it.filter(x => x.s.k === 'ot' || x.d.otD); else if (cat === 'res') it = it.filter(x => !x.u); else if (cat === 'low') it = it.filter(x => x.d.m < 50);
  if (q) it = it.filter(x => [x.d.n, x.u ? uName(x.u, false) : 'rezerwa', x.s.t, x.d.lid && LOC[x.d.lid] && LOC[x.d.lid].n, drvLvl(x.d), 'kat ' + katTxt(x.d)].some(t => t && String(t).toLowerCase().includes(q)));
  const so = ui.kpS || 'name';
  return it.sort(so === 'mor' ? (a, b) => a.d.m - b.d.m : so === 'exp' ? (a, b) => (b.d.x || 0) - (a.d.x || 0) : so === 'pay' ? (a, b) => b.d.w - a.d.w : so === 'veh' ? (a, b) => (a.u ? uName(a.u, false) : '~').localeCompare(b.u ? uName(b.u, false) : '~', 'pl') : (a, b) => a.d.n.localeCompare(b.d.n, 'pl'));
}
function kpRow({ d, s, u }) {
  return `<div class="ktC kpR" data-a="kpOpen" data-id="${d.id}" role="button" tabindex="0"><span class="av">${esc(d.n.slice(0, 1))}<i class="dot ${s.k}"></i></span>
    <div class="grow"><b>${esc(d.n)}${(S.msgs || []).some(m => m.did === d.id && m.st === 'new') ? ' <span class="msgDot">✉️</span>' : ''}</b><small>${u ? `${uIc(u, false)} ${uName(u, false)}` : '🪑 rezerwa'} · ${d.rot ? '🔄 ' : ''}${shTxt(d.sh)} · ${katB(d)}</small><small>${s.ic} ${esc(s.t)}</small></div>
    <div class="ktP"><b>${mL(d.w, drvLid(d))}<span class="ktU">/h</span></b><small class="${d.m < 30 ? 'neg' : d.m < 50 ? 'yel' : 'pos'}">${mIc(d.m)} ${Math.round(d.m)}%</small></div></div>`;
}
const kpCntTxt = n => `${n} ${pl(n, 'pracownik', 'pracowników', 'pracowników')}`;
function kpGraf() { // grafik zmian: każdy pojazd, 24 h
  const hn = Math.floor(clockH(S)) % 24, hd = `<div class="kpGh"><span></span><div>${[0, 6, 12, 18].map(h => `<i style="left:${h / 24 * 100}%">${h}</i>`).join('')}</div></div>`;
  const row = (lbl, ds, add) => `<div class="kpG"><span class="kpGl">${lbl}</span><div class="kpGb">${Array.from({ length: 24 }, (_, h) => { const i = ds.findIndex(d => onSh(d, h + .5)); return `<i class="${i < 0 ? '' : 'd' + i}${h === hn ? ' now' : ''}"></i>`; }).join('')}</div>
    <div class="kpGd">${ds.map((d, i) => `<button class="kpGc d${i}" data-a="kpOpen" data-id="${d.id}">${d.rot ? '🔄 ' : ''}${esc(shortN(d.n))} ${shTxt(d.sh)}</button>`).join('')}${add || ''}</div></div>`;
  let h = hd + S.veh.map(u => row(`${uIc(u, false)} ${uName(u, false)}`, drvsOf(S, u), drvsOf(S, u).length < DRV_MAX ? `<button class="kpGc add" data-a="drvPick" data-id="${u.id}">+ kierowca</button>` : '')).join('');
  const fr = drvFree(S); if (fr.length) h += `<div class="kpGs">🪑 Rezerwa</div>` + fr.map(d => row(`🪑 ${esc(shortN(d.n))}`, [d], '')).join('');
  return S.veh.length || fr.length ? h : '<div class="bzEmpty"><b>Nie masz jeszcze pojazdów ani pracowników</b></div>';
}
function vKadrySite() {
  if (ui.kpId != null) { const d = (S.drv || []).find(x => x.id == ui.kpId); if (d) return kpPage(d); ui.kpId = null; }
  const ds = S.drv || [], st = ds.map(drvStat), cat = ui.kpC || 'all', noD = S.veh.filter(u => !drvsOf(S, u).length).length;
  const cost = ds.reduce((a, d) => a + dayCost(d.w, d.sh), 0), am = ds.length ? ds.reduce((a, d) => a + d.m, 0) / ds.length : 0, otH = ds.reduce((a, d) => a + (d.otD || 0), 0);
  let h = `<div class="bzTop"><div class="bzLogo">kadry<span>.xyx</span></div><button class="bzAdd" data-a="toPraca">+ Zatrudnij</button></div>
    <div class="kpCo">Panel pracownika · <b>${esc(S.name)}</b></div>
    <div class="kpSt">${[[ds.length, 'kierowców'], [st.filter(x => x.k === 'run' || x.k === 'on').length, 'w pracy teraz'], [st.filter(x => x.k === 'res').length, 'w rezerwie'], [noD, 'aut bez kierowcy', noD ? 'neg' : ''], [mH(cost), 'płace na dobę'], [ds.length ? `${mIc(am)} ${Math.round(am)}%` : '—', 'średnie morale'], [`${otH} h`, 'nadgodziny dziś', otH ? 'yel' : ''], [`✉️ ${msgNew(S)}`, 'nowe wiadomości', msgNew(S) ? 'yel' : '']].map(([v, l, c]) => `<div><b class="${c || ''}">${v}</b><span>${l}</span></div>`).join('')}</div>
    <label class="bzSearch"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 3a7 7 0 0 1 5.6 11.2l5.1 5.1-1.4 1.4-5.1-5.1A7 7 0 1 1 10 3Zm0 2a5 5 0 1 0 0 10 5 5 0 0 0 0-10Z"/></svg><input data-kpq placeholder="Szukaj: imię, pojazd, miasto, kat." value="${esc(ui.kpQ || '')}" enterkeyhint="search"></label>
    <div class="bzCats">${KPCAT.map(([id, n, i]) => `<button class="${id === cat ? 'on' : ''}" data-a="kpC" data-v="${id}"><i>${i}${id === 'msg' && msgNew(S) ? `<sup class="brBadge">${msgNew(S)}</sup>` : ''}</i><span>${n}</span></button>`).join('')}</div>`;
  if (cat === 'msg') return h + msgList();
  if (cat === 'zak') return h + wkList();
  if (cat === 'graf') return h + `<div class="mut small" style="margin:2px 0 8px">${ds.some(d => d.rot) ? `🔄 Następna rotacja zmian: dzień ${rotDay(S)}, 6:00 (za ${durTxt(rotIn(S) * HOUR)}). ` : ''}Kolorowe pola — godziny zmian kierowców (do 3 na auto: ranna, popołudniowa, nocna). Pojazd jeździ tylko w tych godzinach; ramka — teraz. Dotknij kierowcy, żeby zmienić jego zmianę.</div>` + kpGraf();
  const it = kpList();
  h += `<div class="bzBar"><b id="kpCnt">${kpCntTxt(it.length)}</b><select data-in="kpS" aria-label="Sortuj">${[['name', 'Imię'], ['veh', 'Pojazd'], ['mor', 'Najniższe morale'], ['exp', 'Doświadczenie'], ['pay', 'Najwyższa płaca']].map(([k, n]) => `<option value="${k}" ${k === (ui.kpS || 'name') ? 'selected' : ''}>${n}</option>`).join('')}</select></div>`;
  h += `<div id="kpRes" class="ktL">${it.map(kpRow).join('') || `<div class="bzEmpty"><b>${ds.length ? 'Nikt nie pasuje' : 'Nie masz jeszcze pracowników'}</b>${ds.length ? '' : '<button class="btn p s" data-a="toPraca">Znajdź kierowców na praca.xyx</button>'}</div>`}</div>`;
  if (ds.length) h += `<div class="kpAct"><span class="grow small">🔄 Rotacja zmian co tydzień<br><span class="mut">${ds.filter(d => d.rot).length}/${ds.length} kierowców · następna: dzień ${rotDay(S)}, 6:00</span></span><button class="btn s" data-a="drvRotAll" data-v="1">Włącz wszystkim</button><button class="btn s" data-a="drvRotAll" data-v="0">Wyłącz</button></div>`;
  if (ds.length) h += `<div class="kpAct"><span class="grow small">Podwyżka dla wszystkich</span>${[5, 10].map(p => `<button class="btn s" data-a="kpRaise" data-v="${p}">${ui.bzArm === 'raise' + p ? `Na pewno +${p}%?` : `+${p}%`}</button>`).join('')}</div>`;
  return h;
}
function kpPage(d) { // karta pracownika
  const u = S.veh.find(v => v.id === d.vid), s = drvStat(d), lid = drvLid(d), cur = curOfCC(d.cc), mw = minW(d.cc), ex = drvExp(d), len = shLen(d.sh), t = drvTarget(d), why = drvWhy(d), y = drvYrs(d), f = drvFd(d);
  const opts = S.veh.filter(v => v.id === d.vid || (katOk(d, v) && drvsOf(S, v).length < DRV_MAX)).sort((a, b) => km(a.home, lid) - km(b.home, lid));
  const hn = Math.floor(clockH(S)) % 24, cells = Array.from({ length: 24 }, (_, h) => `<i class="${onSh(d, h + .5) ? (isNight(h) ? 'n' : 'd0') : ''}${h === hn ? ' now' : ''}"></i>`).join('');
  const nH = nightH(d.sh), mate = u ? drvsOf(S, u).filter(x => x !== d) : [];
  const om = (S.msgs || []).filter(m => m.did === d.id && m.st === 'new');
  return `<div class="kpP"><button class="kpBack" data-a="kpList">${BRI.back}<span>Wszyscy pracownicy</span></button>${om.map(msgCard).join('')}
    <div class="cvHero"><span class="av">${esc(d.n.slice(0, 1))}</span><div><b>${esc(d.n)}</b><small>${d.age ? `${d.age} ${pl(d.age, 'rok', 'lata', 'lat')} · ` : ''}${d.lid && LOC[d.lid] ? esc(LOC[d.lid].n) + ' ' + flag(LOC[d.lid].cc) : ''}</small><small class="kpS ${s.k}">${s.ic} ${esc(s.t)}</small></div></div>
    <div class="bzParams">${[['Stanowisko', `Kierowca · kat. ${katTxt(d)}`], ['Doświadczenie', `${drvLvl(d)} · ${yrTxt(d)}`], ['Zatrudniony', `dzień ${hireDay(d)}`], ['U Ciebie', `${Math.round(d.hW || 0)} h pracy`],
      ['Nadgodziny', d.otD || d.otY ? `dziś ${d.otD || 0} h · wczoraj ${d.otY || 0} h` : 'brak'], ['Wypłacono', mL(d.paidT || 0, lid)], ['Staż za kółkiem', `${Math.round(d.x || 0).toLocaleString('pl-PL')} h`], ['Kraj zatrudnienia', `${flag(d.cc)} ${esc(cName(d.cc))}`]].map(([a, b]) => `<span><i>${a}</i>${b}</span>`).join('')}</div>
    <h3>Pojazd</h3>
    <select data-in="kpV" data-id="${d.id}"><option value="">🪑 Rezerwa — bez pojazdu</option>${opts.map(v => `<option value="${v.id}" ${v.id === d.vid ? 'selected' : ''}>${uIc(v, false)} ${uName(v, false)} (${esc(LOC[v.home] ? LOC[v.home].n : '?')}) · ${drvsOf(S, v).length}/${DRV_MAX}</option>`).join('')}</select>
    ${u ? `<div class="mut small" style="margin-top:6px">${uIc(u, false)} Teraz: ${esc(vehLine(u))}${mate.length ? ` · drugi kierowca: ${mate.map(x => `<button class="lnk" data-a="kpOpen" data-id="${x.id}">${esc(x.n)} (${shTxt(x.sh)})</button>`).join(', ')}` : ' · jedyny kierowca tego auta'}</div>` : `<div class="mut small" style="margin-top:6px">W rezerwie dostaje płacę za zmianę, ale nie jeździ.</div>`}
    <h3>Zmiana</h3>
    <div class="row" style="gap:6px"><select data-in="kpH0" data-id="${d.id}">${Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${h === d.sh[0] ? 'selected' : ''}>${hhmm(h)}</option>`).join('')}</select><span class="mut">–</span>
      <select data-in="kpH1" data-id="${d.id}">${Array.from({ length: 24 }, (_, h) => h + 1).map(h => `<option value="${h % 24}" ${h % 24 === d.sh[1] ? 'selected' : ''}>${h === 24 ? '24:00' : hhmm(h)}</option>`).join('')}</select><span class="grow mut small" style="text-align:right">${len} h${len > 8 ? ' · <span class="neg">ponad 8 h</span>' : ''}</span></div>
    <div class="h24 kp">${cells}</div><div class="h24l"><span>0</span><span>6</span><span>12</span><span>18</span><span>24</span></div>
    <div class="mut small" style="margin-top:4px">${nH ? `${nH} h nocnych (22–6) — +25% za te godziny. ` : ''}Po końcu zmiany kończy kurs i wraca do bazy — nadgodziny +25%.</div>
    <button class="rotB ${d.rot ? 'on' : ''}" data-a="drvRot" data-id="${d.id}"><span class="sw"><i></i></span><span class="grow"><b>🔄 Rotacja zmian co tydzień</b><small>${d.rot ? rotTxt(d) : 'nocka → popołudnie → rano → nocka… — każdy po kolei ma nocki, morale lepsze niż przy stałej nocce'}</small></span></button>
    <h3>Płaca</h3>
    <div class="row" style="gap:8px"><input type="number" inputmode="decimal" step="0.1" min="${(mw * rate(cur)).toFixed(2)}" value="${(d.w * rate(cur)).toFixed(2)}" data-in="kpW" data-id="${d.id}" style="flex:1"><span class="mut small">${cur}/h</span></div>
    <div class="chips">${[['minimalna', mw], ['oczekiwana', ex], ['+10%', ex * 1.1], ['+25%', ex * 1.25]].map(([n, v]) => `<button data-a="kpWset" data-id="${d.id}" data-v="${v}">${n} · ${mL(v, lid)}</button>`).join('')}</div>
    <div class="mut small" style="margin-top:4px">Oczekuje ${mL(ex, lid)}/h · minimalna (${flag(d.cc)} ${esc(cName(d.cc))}) ${mL(mw, lid)}/h · koszt ${mL(dayCost(d.w, d.sh), lid)} na dobę</div>
    <h3>Morale</h3>
    <div class="row" style="gap:10px"><div class="mbar grow" style="margin:0"><i style="width:${d.m}%"></i><b style="left:${t}%"></b></div><b class="mor ${d.m < 30 ? 'bad' : d.m < 50 ? 'mid' : ''}">${mIc(d.m)} ${Math.round(d.m)}%</b></div>
    <div class="mut small" style="margin-top:4px">${why.length ? why.join(' · ') : 'zadowolony'}${Math.abs(t - d.m) > 3 ? ` — ${t > d.m ? 'rośnie' : 'spada'} do ${Math.round(t)}%` : ''}${d.m < 30 ? ' · <span class="neg">może odejść!</span>' : d.m < 50 ? ' · jedzie wolniej i pali więcej' : ''}</div>
    <h3>Wpływ na jazdę</h3>
    <div class="bzParams">${[['Czas jazdy', f.t < 1 ? `${((1 - f.t) * 100).toFixed(1).replace('.', ',')}% szybciej` : f.t > 1 ? `<span class="neg">${((f.t - 1) * 100).toFixed(1).replace('.', ',')}% wolniej</span>` : 'bez zmian'], ['Paliwo', f.f < 1 ? `${((1 - f.f) * 100).toFixed(1).replace('.', ',')}% mniej` : f.f > 1 ? `<span class="neg">${((f.f - 1) * 100).toFixed(1).replace('.', ',')}% więcej</span>` : 'bez zmian']].map(([a, b]) => `<span><i>${a}</i>${b}</span>`).join('')}</div>
    <div class="btns" style="margin-top:14px">${u ? `<button class="btn" style="flex:1" data-a="kpRes" data-id="${d.id}">Do rezerwy</button>` : ''}<button class="btn" style="flex:1" data-a="kpFire" data-id="${d.id}">${ui.drvFire === d.id ? 'Na pewno zwolnić?' : 'Zwolnij'}</button></div></div>`;
}
function vBazar() {
  const cur = brCur(), fresh = !ui.brL && ui.brDone && Date.now() - ui.brDone < 500;
  const page = ui.brL ? brSkel(cur) : BR_K.includes(cur) && cur !== 'kp' && !(S.brAcc || {})[cur] ? accPage(cur) : BR_K.includes(cur) && !lgOn(cur) ? lgPage(cur) : cur === 'kp' ? vKadrySite() : cur === 'home' ? brHomePage() : cur === 'err' ? brErrPage() : cur === 'kt' ? vKontraktySite() : cur === 'pr' ? vPracaSite() : vBazar0();
  return `<div class="bz brw">${brChrome()}<div class="brPage ${fresh ? 'in' : ''}">${page}</div></div>`;
}
function brBack() { if (!(ui.bhi > 0)) return false; ui.bhi--; $('modal').hidden = true; brApply(ui.bh[ui.bhi]); brLoad(320); $('view').scrollTop = 0; return true; }
function vBazar0() {
  const me = USER && USER.uid, cat = ui.bzC || 'all';
  let h = `<div class="bz"><div class="bzTop"><div class="bzLogo">bazar<span>.xyx</span></div>${me && DB ? '<button class="bzAdd" data-a="bzNew">+ Dodaj ogłoszenie</button>' : ''}</div>`;
  if (!me || !DB) h += `<div class="bzNote">Ogłoszenia graczy i licytacje komornicze działają po zalogowaniu. Używane auta z komisów kupisz i bez konta.</div>`;
  const ai = aiUsed(), it = bzList(), all = { all: BZ.length + AUC.length + ai.length, kom: AUC.length, ai: ai.length, moje: me ? BZ.filter(x => x.uid === me).length : 0, fav: Object.keys(S.bzFav || {}).filter(id => BZ.some(x => x.id === id) || AUC.some(x => x.id === id) || ai.some(x => x.id === id)).length };
  for (const c of ['veh', 'plot', 'zab']) all[c] = [...BZ, ...AUC, ...ai].filter(x => x.d && bzCat(x) === c).length;
  h += `<label class="bzSearch"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 3a7 7 0 0 1 5.6 11.2l5.1 5.1-1.4 1.4-5.1-5.1A7 7 0 1 1 10 3Zm0 2a5 5 0 1 0 0 10 5 5 0 0 0 0-10Z"/></svg><input data-bq placeholder="Czego szukasz? np. TIR, młyn, Dębno" value="${esc(ui.bzQ || '')}" enterkeyhint="search"></label>
    <div class="bzCats">${BZCAT.map(([id, n, i]) => `<button class="${id === cat ? 'on' : ''} ${id}" data-a="bzC" data-v="${id}"><i>${i}${all[id] ? `<b>${all[id] > 99 ? '99+' : all[id]}</b>` : ''}</i><span>${n}</span></button>`).join('')}</div>
    <div class="bzBar"><b id="bzCnt">${bzCntTxt(it.length)}</b><select data-in="bzS" aria-label="Sortuj">${[['new', 'Najnowsze'], ['cheap', 'Najtańsze'], ['exp', 'Najdroższe'], ['near', 'Najbliżej']].map(([k, n]) => `<option value="${k}" ${k === (ui.bzS || 'new') ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
    ${cat === 'ai' ? '<div class="bzNote ai">Komisy i firmy wystawiają używane auta co dobę gry; ogłoszenie wisi 3 doby. Taniej niż nowe, ale z przebiegiem. Komis dowozi auto do Twojego garażu (płatny dowóz) — potrzebujesz w nim wolnego miejsca.</div>' : ''}
    ${cat === 'kom' ? '<div class="bzNote">Rzeczy zajęte przez komornika za niespłacone kredyty. Cena spada o 10% co dobę gry, najniżej do 30% wartości.</div>' : ''}
    <div id="bzRes" class="bzGrid">${bzGrid(it)}</div></div>`;
  return h;
}
function bzFind(id, src) { const x = (src === 'auc' ? AUC : src === 'ai' ? aiUsed() : BZ).find(a => a.id === id); return x && LOC[x.lid] && x.d ? { ...x, src, pr: src === 'auc' ? aucPrice(x) : x.price, cat: bzCat(x) } : null; }
function bzOpen(id, src) { // strona ogłoszenia
  const x = bzFind(id, src), m = $('modal'); ui.bzOpen = { id, s: src };
  if (!x) { if (!m.hidden && m.querySelector('.bzDet')) m.innerHTML = `<div class="sheet bzDet"><div class="row"><b class="grow">Ogłoszenie nieaktualne</b><button class="btn s" data-a="close">Zamknij</button></div><div class="mut" style="margin-top:8px">Ktoś już je kupił albo sprzedający je wycofał.</div></div>`; return; }
  const fee = src === 'ai' ? aiFee(x) : 0, me = USER && USER.uid, mine = src === 'bz' && !!me && x.uid === me, est = bzEst(x), l = LOC[x.lid], err = mine ? '' : src === 'auc' ? aucCan(x) : aucCan(x, x.pr + fee), fav = (S.bzFav || {})[id], act = src === 'auc' ? 'bzAuc' : src === 'ai' ? 'bzAi' : 'bzBuy';
  const hqs = Object.keys(S.L).length ? Object.keys(S.L) : [S.hl], near = hqs.sort((a, b) => km(a, x.lid) - km(b, x.lid))[0], dk = km(near, x.lid);
  const ratio = est ? x.pr / est : 1, chk = ratio < .9 ? ['good', `Dobra cena — ${Math.round((1 - ratio) * 100)}% poniżej wartości`] : ratio > 1.1 ? ['high', `Cena ${Math.round((ratio - 1) * 100)}% powyżej wartości`] : ['ok', 'Cena rynkowa'];
  let par = [], extra = '';
  if (x.k === 'veh') { const d = x.d, k = VEH[d.k], up = VUP[(d.lv || 1) - 1];
    par = [['Typ', k.n], ['Ładowność', `${String(Math.round(k.cap * up.cap * 100) / 100).replace('.', ',')} t`], ['Ulepszenia', `${d.lv || 1}/${VUP.length} · ${up.n.toLowerCase()}`], ['Przebieg', `${Math.round(d.odo || 0).toLocaleString('pl-PL')} km`],
      ['Przegląd za', `${Math.max(0, Math.round(SVC_KM - ((d.odo || 0) - (d.svc || 0)))).toLocaleString('pl-PL')} km`], ['Spalanie', `${Math.round(k.l100 * up.fuel)} l/100 km`], ['Garaż', ['mała', 'średnia', 'duża'][VCLS[d.k]] + ' działka lub większa']];
  } else { const p = x.d.p, side = Math.round(pSide(p)), bs = x.d.b || [];
    par = [['Rozmiar', PSZ[p.sz].n.toLowerCase()], ['Powierzchnia', `${(side * side).toLocaleString('pl-PL')} m²`], ['Poziom', `${p.lv}/${PMAX} · ${p.lv} ${pl(p.lv, 'miejsce', 'miejsca', 'miejsc')} na zabudowę`],
      ...(p.g ? [['Garaż', `poz. ${p.g} · ${p.g * GSLOT[p.sz]} ${pl(p.g * GSLOT[p.sz], 'miejsce', 'miejsca', 'miejsc')}`]] : []), ...(p.mg ? [['Magazyn', `poz. ${p.mg} · ${qty(MAGB[p.sz] * Math.pow(10, (p.mg - 1) / (MAGMAX - 1)))} t`]] : []),
      ['Teren', `${l.t === 'm' ? 'miasto' : 'wieś'} · podatek ${Math.round(taxOf(x.lid) * 100)}%`]];
    if (bs.length) extra = `<h3>Zabudowa</h3><div class="bzBld">${bs.filter(b => B[b.t]).map(b => { const g = mainG(b.t), dp = DEP.find(e => e.id === B[b.t].d) || { i: '🏭' };
      return `<div class="row"><span class="bzBi">${dp.i}</span><div class="grow"><b>${B[b.t].n}</b> <span class="mut small">poz. ${b.l}/${LVMAX}</span><div class="mut small">${qty(capQ(b.t, b.l))} ${G[g].u}/h · ${G[g].n.toLowerCase()}</div></div><span class="mut small">${mL(cumCost(b.t, b.l), x.lid)}</span></div>`; }).join('')}</div>`;
  }
  const arm = ui.bzArm === id;
  const buy = mine ? (arm ? `<button class="btn bzBad" data-a="bzDel" data-id="${id}">Na pewno wycofać?</button>` : `<button class="btn" data-a="bzDel" data-id="${id}">Wycofaj ogłoszenie</button>`)
    : arm && !err ? `<button class="btn p bzBuy" data-a="${act}" data-id="${id}">Potwierdź zakup — ${mL(x.pr + fee, x.lid)}</button>`
    : `<button class="btn p bzBuy" data-a="${act}" data-id="${id}" ${err ? 'disabled' : ''}>${src === 'auc' ? 'Kup z licytacji' : 'Kup teraz'}</button>`;
  m.hidden = false;
  m.innerHTML = `<div class="sheet bzDet"><div class="row bzCrumb"><span class="grow">bazar › ${BZCAT.find(c => c[0] === (src === 'auc' ? 'kom' : src === 'ai' ? 'ai' : x.cat))[1]}</span><button class="btn s" data-a="close">Zamknij</button></div>
    <div class="bzHero">${bzPic(x)}${bzTags(x, mine)}</div>
    <div class="bzWhen">${src === 'auc' ? `Licytacja od ${Math.floor(Math.max(0, gNow() - (x.tg || 0)) / DAY)} ${pl(Math.floor(Math.max(0, gNow() - (x.tg || 0)) / DAY), 'doby', 'dób', 'dób')} gry` : `Dodane ${x.when || bzWhen(x.ts)}${src === 'ai' && x.left > 0 ? ` · zniknie za ${durTxt(x.left * DAY)}` : ''}`}</div>
    <h1 class="bzH">${esc(x.name)}</h1>
    <div class="bzPrice">${mL(x.pr, x.lid)}${src === 'auc' && x.pr < x.p0 - 1 ? ` <s>${mL(x.p0, x.lid)}</s>` : ''}</div>
    ${src === 'auc' && x.pr > x.p0 * .31 ? `<div class="mut small">Jutro taniej o 10% (${mL(Math.max(x.p0 * .3, x.pr - x.p0 * .1), x.lid)})</div>` : ''}
    ${est ? `<div class="bzCheck ${chk[0]}"><b>${chk[1]}</b><span>Wartość szacunkowa: ${mL(est, x.lid)}</span></div>` : ''}
    ${src === 'ai' && aucGar(x) ? `<div class="mut small">🚚 Komis dowiezie auto do garażu w ${esc(LOC[aucGar(x)].n)} — dowóz ${mL(fee, x.lid)} (${kmTxt(km(x.lid, aucGar(x)))}).</div>` : ''}
    <div class="btns bzAct">${buy}<button class="btn bzHeart ${fav ? 'on' : ''}" data-a="bzFav" data-id="${id}" data-m="1" aria-label="Obserwuj">${fav ? '♥' : '♡'}</button></div>
    ${err ? `<div class="warn">${esc(err)}</div>` : arm && !mine ? `<div class="mut small">Zapłacisz ${mL(x.pr + fee, x.lid)} (${curOf(x.lid)}). ${x.k === 'veh' ? (src === 'ai' ? `Auto czeka w garażu: ${esc(LOC[aucGar(x)] ? LOC[aucGar(x)].n : '?')}.` : `Pojazd stoi w ${esc(l.n)}, przypisany do garażu: ${esc(LOC[aucGar(x)] ? LOC[aucGar(x)].n : '?')}.`) : 'Działka z zabudową od razu przechodzi na Ciebie.'}</div>` : ''}
    <h3>Parametry</h3><div class="bzParams">${par.map(([a, b]) => `<span><i>${a}</i>${esc(b)}</span>`).join('')}</div>
    ${extra}
    <h3>Opis</h3><div class="bzDesc">${x.desc ? esc(x.desc) : src === 'auc' ? `Zajęte przez komornika za niespłacony kredyt firmy ${esc(x.from || '?')}. Sprzedaż w stanie, w jakim zostało zajęte.` : '<span class="mut">Sprzedający nie dodał opisu.</span>'}</div>
    <h3>Lokalizacja</h3><div class="bzLoc"><span class="bzPin">📍</span><div class="grow"><b>${esc(l.n)}</b>, ${esc(rName(l) || cName(l.cc))}<div class="mut small">${flag(l.cc)} ${esc(cName(l.cc))} · ${dk < 1 ? 'w Twojej miejscowości' : `${kmTxt(dk)} od ${esc(LOC[near].n)}`}</div></div></div>
    <div class="bzSeller"><span class="bzAv" style="background:${esc(src === 'auc' ? '#5b6672' : x.col || '#7d8a99')}">${src === 'auc' ? '⚖️' : esc(String(x.from || '?').slice(0, 1).toUpperCase())}</span><div class="grow"><b>${src === 'auc' ? 'Komornik sądowy' : esc(x.from || '?')}</b><div class="mut small">${src === 'auc' ? `dłużnik: ${esc(x.from || '?')}` : src === 'ai' ? 'komis · sprzedawca komputerowy' : mine ? 'to Ty' : 'sprzedający · gracz'}</div></div></div>
  </div>`;
}
function bzNewSheet() { // dodawanie ogłoszenia
  const N = ui.bzN || (ui.bzN = { k: 'veh' }), my = bzMine(), list = my[N.k], sel = list.find(x => x.key === N.id && !x.err), m = $('modal');
  const est = sel ? bzEst(sel) : 0, c = sel ? curOf(sel.lid) : homeCur(), pr = N.pr ?? '';
  m.hidden = false;
  m.innerHTML = `<div class="sheet bzDet bzNew"><div class="row"><b class="grow" style="font-size:19px">Dodaj ogłoszenie</b><button class="btn s" data-a="close">Zamknij</button></div>
    <div class="seg3 seg2" style="margin-top:12px">${[['veh', 'Pojazd'], ['plot', 'Działka']].map(([k, n]) => `<button class="${k === N.k ? 'on' : ''}" data-a="bzNk" data-v="${k}">${n}</button>`).join('')}</div>
    <label class="f">Co sprzedajesz?</label>
    <div class="bzPick">${list.length ? list.map(x => `<button class="${x.key === N.id ? 'on' : ''}" data-a="bzNi" data-v="${esc(x.key)}" ${x.err ? 'disabled' : ''}>
      <span class="bzMini">${bzPic({ ...x, col: S.color })}</span><span class="grow"><b>${esc(x.k === 'veh' ? `${uName(x.u, false)}${x.d.lv > 1 ? ` · poz. ${x.d.lv}` : ''}` : bzTitle('plot', x.lid, x.d))}</b>
      <small>${esc(LOC[x.lid] ? LOC[x.lid].n : '?')}${x.err ? ` · <em>${esc(x.err)}</em>` : ` · wartość ok. ${mL(bzEst(x), x.lid)}`}</small></span></button>`).join('')
      : `<div class="mut small">${N.k === 'veh' ? 'Nie masz pojazdów.' : 'Nie masz działek.'}</div>`}</div>
    ${sel ? `<label class="f">Cena (${c})</label><div class="bzPr"><input id="bzPrice" type="number" inputmode="decimal" min="1" step="any" data-bzn="pr" value="${esc(pr)}"><span>${c}</span></div>
      <div class="chips">${[[.8, 'Szybka sprzedaż'], [1, 'Rynkowa'], [1.2, '+20%']].map(([k, n]) => `<button data-a="bzPr" data-v="${k}">${n} · ${mL(est * k, sel.lid)}</button>`).join('')}</div>
      <label class="f">Opis (nieobowiązkowy)</label><textarea id="bzDesc" data-bzn="desc" maxlength="400" rows="3" placeholder="${N.k === 'veh' ? 'Np. stan, przebieg, dlaczego sprzedajesz' : 'Np. co produkują zakłady, dojazd, okolica'}">${esc(N.desc || '')}</textarea>
      <div class="bzInfoBox">${N.k === 'veh' ? 'Na czas ogłoszenia pojazd wychodzi z firmy' + (sel.u && sel.u.r ? ' i przestaje jeździć na swojej trasie' : '') + '.' : 'Na czas ogłoszenia działka wychodzi z firmy razem z zabudową — zakłady nie produkują, a towar z ich składów i magazynu zostaje na placu w tej miejscowości.'} Wycofanie ogłoszenia oddaje wszystko. Pieniądze dostaniesz, gdy kupi je inny gracz — także gdy nie grasz. Cena najwyżej ${mL(bzMax(est), sel.lid)}.</div>
      <div class="btns"><button class="btn p" style="flex:1;min-height:50px" data-a="bzGo">Opublikuj ogłoszenie</button></div>` : '<div class="mut small" style="margin-top:8px">Wybierz, co chcesz wystawić.</div>'}
  </div>`;
}
function bzPost() { // publikacja ogłoszenia
  const N = ui.bzN; if (!N || !DB || !USER) { toast('Ogłoszenia działają po zalogowaniu'); return; }
  const sel = bzMine()[N.k].find(x => x.key === N.id); if (!sel) return; if (sel.err) { toast(sel.err); return; }
  const c = curOf(sel.lid), price = (+String($('bzPrice') ? $('bzPrice').value : N.pr).replace(',', '.')) / rate(c), desc = clean(($('bzDesc') ? $('bzDesc').value : N.desc) || '').trim().slice(0, 400), est = bzEst(sel);
  if (!(price >= 1)) { toast('Podaj cenę'); return; }
  if (price > bzMax(est)) { toast(`Za wysoka cena — najwyżej ${mL(bzMax(est), sel.lid)}`); return; }
  let la, lo, undo, lid = sel.lid; const d = sel.d;
  if (N.k === 'veh') { const u = sel.u; lid = u.at; [la, lo] = uHere(u); S.veh = S.veh.filter(x => x !== u); undo = () => S.veh.push(u); }
  else { const L = S.L[lid], p = sel.p, bs = L.bld.filter(b => b.p === p.id); la = p.la; lo = p.lo;
    for (const o of [p, ...bs]) if (o.inv) { for (const g in o.inv) if (o.inv[g] > 1e-9) { L.yard = L.yard || {}; L.yard[g] = (L.yard[g] || 0) + o.inv[g]; } o.inv = {}; }
    L.bld = L.bld.filter(b => b.p !== p.id); L.P = plots(L).filter(x => x !== p); syncGar(L);
    undo = () => { plots(L).push(p); L.bld.push(...bs); syncGar(L); }; }
  const name = bzTitle(N.k, lid, d), doc = { uid: USER.uid, from: clean(S.name), col: S.color, k: N.k, lid, la: la ?? LOC[lid].la, lo: lo ?? LOC[lid].lo, price: Math.round(price * 100) / 100, d, name, desc, ts: Date.now(), tg: S.clock };
  save(); $('modal').hidden = true; render(true);
  DB.collection('ogloszenia').add(doc).then(() => { addNews(S, `🏷️ Wystawiono ogłoszenie: ${name} (${LOC[lid].n}) za ${mL(doc.price, lid)}`); toast('Ogłoszenie opublikowane'); ui.bzN = null; ui.bzC = 'moje'; ui.tab = 'bazar'; save(); render(true); })
    .catch(() => { undo(); save(); render(true); toast('Nie udało się dodać ogłoszenia (sprawdź reguły Firestore)'); });
}
function bzGive(x, back) { // rzecz z ogłoszenia trafia do firmy (kupno albo wycofanie)
  if (x.k === 'veh') { const home = back && x.d.home && S.L[x.d.home] ? x.d.home : aucGar(x) || x.d.home || x.lid;
    S.veh.push({ id: S.nid++, k: x.d.k, home, at: x.lid, pos: [x.la, x.lo], st: 'idle', from: null, to: null, g: null, q: 0, eta: 0, dur: 1, lv: x.d.lv || 1, odo: x.d.odo || 0, svc: x.d.svc || 0 }); }
  else { const L = ensureL(S, x.lid), p = { id: S.nid++, ...x.d.p }; plots(L).push(p);
    for (const b of x.d.b || []) if (B[b.t]) L.bld.push({ id: S.nid++, t: b.t, l: b.l, st: '', p: p.id, pw: b.pw || 1, ...(b.auto === false ? { auto: false } : {}) }); syncGar(L); }
}
function bzBuy(id) {
  const a = BZ.find(x => x.id === id); if (!a || !DB || !USER) return;
  if (a.uid === USER.uid) return; const err = aucCan(a, a.price); if (err) { toast(err); return; }
  const ref = DB.collection('ogloszenia').doc(id), pay = DB.collection('payments').doc(id);
  DB.runTransaction(tx => tx.get(ref).then(d => { if (!d.exists) return null; const x = { id: d.id, ...d.data() }; tx.delete(ref);
    tx.set(pay, { to: x.uid, from: USER.uid, fromName: clean(S.name), lid: x.lid, amt: x.price, ad: { k: x.k, name: x.name }, ts: Date.now() }); return x; }))
    .then(x => { ui.bzArm = null;
      if (!x) { toast('Ktoś już to kupił'); bzOpen(id, 'bz'); return; }
      payC(S, curOf(x.lid), x.price); bzGive(x, false);
      addNews(S, `🏷️ Kupiono z ogłoszenia: ${x.name} (${LOC[x.lid].n}) od ${clean(x.from || '?')} za ${mL(x.price, x.lid)}`); toast(`Kupione — ${mL(x.price, x.lid)}`);
      $('modal').hidden = true; save(); render(true); })
    .catch(() => { ui.bzArm = null; toast('Nie udało się kupić (sprawdź reguły Firestore)'); });
}
function bzCancel(id) {
  const ref = DB.collection('ogloszenia').doc(id);
  DB.runTransaction(tx => tx.get(ref).then(d => { if (!d.exists) return null; const x = d.data(); if (x.uid !== USER.uid) return null; tx.delete(ref); return x; }))
    .then(x => { ui.bzArm = null; if (!x) { toast('Ogłoszenie nieaktualne — możliwe, że ktoś je właśnie kupił'); return; }
      bzGive(x, true); addNews(S, `🏷️ Wycofano ogłoszenie: ${x.name} — wraca do firmy`); toast('Ogłoszenie wycofane'); $('modal').hidden = true; save(); render(true); })
    .catch(() => { ui.bzArm = null; toast('Nie udało się wycofać ogłoszenia'); });
}
// ===== KONTRAKTY GRACZY (Firestore kontrakty/{id}): zleceniodawca blokuje całą kwotę, dowożący dostaje zapłatę z niej przy każdej dostawie =====
let KT = [];
function listenKt() { if (!DB || ui.ktUnsub) return; ui.ktUnsub = 1; ui.ktUnsub = DB.collection('kontrakty').onSnapshot(sn => { KT = sn.docs.map(d => ({ id: d.id, ...d.data() })); ktSync(); bzRefresh(); }, () => {}); }
function ktSync() { // moje zlecenia: rozliczenie po końcu; przyjęte kontrakty: koniec, gdy zleceniodawca zamknął
  if (!S || !USER) return; const me = USER.uid, now = S.clock;
  for (const x of KT) if (x.uid === me && (x.st === 'end' || (x.st === 'on' && now >= x.t0 + x.days * DAY))) ktSettle(x.id);
  for (const c of S.ct || []) if (c.kind === 'p' && c.st === 'on' && !KT.some(x => x.id === c.doc && x.st === 'on' && x.taker === me)) { c.st = 'end'; ctFree(S, c); addNews(S, `📄 Kontrakt gracza ${c.fn} zakończony`); }
}
function ktSettle(id) { // zwrot niewykorzystanej kwoty i usunięcie zlecenia (raz — transakcja)
  ui.ktBusy = ui.ktBusy || {}; if (ui.ktBusy[id]) return; ui.ktBusy[id] = 1;
  const ref = DB.collection('kontrakty').doc(id);
  DB.runTransaction(tx => tx.get(ref).then(d => { if (!d.exists) return null; const x = d.data(); if (x.uid !== USER.uid) return null; tx.delete(ref); return x; }))
    .then(x => { if (!x) return; const back = Math.max(0, (x.tot || 0) - (x.paid || 0)); if (back > 0) earnC(S, curOf(x.lid), back);
      addNews(S, `📄 Zlecenie ${G[x.g] ? G[x.g].n : ''} zakończone — dostarczono ${uq(Object.values(x.done || {}).reduce((a, b) => a + b, 0), x.g)}, zapłacono ${mL(x.paid || 0, x.lid)}${back > 0 ? `, wraca ${mL(back, x.lid)}` : ''}`); save(); render(false); })
    .catch(() => {}).finally(() => { delete ui.ktBusy[id]; });
}
function pendKt(p) { // dostawa na kontrakt gracza: zapłata z zablokowanej kwoty, towar do jego składu
  if (!DB || !USER) { S.pend.shift(); pendNPC(p); return; }
  ui.pendBusy = true; const id = p.fid.slice(2), ref = DB.collection('kontrakty').doc(id);
  DB.runTransaction(tx => tx.get(ref).then(d => {
    if (!d.exists) return { took: 0 }; const x = d.data(); if (x.st !== 'on' || x.taker !== USER.uid) return { took: 0 };
    const day = Math.floor((S.clock - x.t0) / DAY); if (day < 0 || day >= x.days) return { took: 0 };
    const done = { ...(x.done || {}) }, took = Math.max(0, Math.min(p.q, x.per - (done[day] || 0), ((x.tot || 0) - (x.paid || 0)) / x.price));
    if (took > 1e-9) { done[day] = (done[day] || 0) + took; tx.update(ref, { done, paid: (x.paid || 0) + took * x.price, ts: Date.now() });
      tx.set(DB.collection('deliveries').doc(), { to: x.uid, from: USER.uid, fromName: S.name, lid: x.lid, sid: x.sid, g: x.g, q: took, ts: Date.now(), kt: id }); }
    return { took, price: x.price, name: x.from, day };
  })).then(r => {
    S.pend.shift();
    if (r.took > 0) { const rev = r.took * r.price * (1 - taxOf(p.lid)); earnC(S, curOf(p.lid), rev); fin(S, 'sprz', rev); fq(S, 2, p.g, r.took); pxAdd(S, p.g, 's', rev, r.took);
      const c = (S.ct || []).find(c => c.fid === p.fid); if (c) c.done[r.day] = (c.done[r.day] || 0) + r.took;
      addNews(S, `📄 Kontrakt gracza ${clean(r.name || '?')}: zapłata ${mL(rev, p.lid)} za ${uq(r.took, p.g)} ${G[p.g].n}`); }
    if (p.q - (r.took || 0) > 1e-9) pendNPC({ ...p, q: p.q - (r.took || 0) }); // ponad normę — sprzedaż na miejscu
    save(); render(false);
  }).catch(() => {}).finally(() => { ui.pendBusy = false; });
}
function ktRev(drop, q) { // ile zapłaci kontrakt gracza za ten kurs (do dzisiejszej normy)
  const c = (S.ct || []).find(c => c.fid === drop.id && c.st === 'on'); return c ? Math.min(q, ctLeft(c)) * c.price * (1 - taxOf(c.lid)) : 0;
}
function ktAcc(id) { // przyjęcie kontraktu gracza
  const x = KT.find(k => k.id === id); if (!x || !DB || !USER || x.uid === USER.uid) return;
  if ((S.ct || []).filter(c => c.st === 'on').length >= CT_MAX) { toast(`Najwyżej ${CT_MAX} kontraktów naraz`); return; }
  const ref = DB.collection('kontrakty').doc(id), t0 = S.clock;
  DB.runTransaction(tx => tx.get(ref).then(d => { if (!d.exists || d.data().st !== 'open') return null; tx.update(ref, { st: 'on', taker: USER.uid, takerName: clean(S.name), t0 }); return { id: d.id, ...d.data() }; }))
    .then(x => { ui.bzArm = null; if (!x) { toast('Ktoś już przyjął ten kontrakt'); return; }
      (S.ct = S.ct || []).push({ id: 'p:' + x.id, kind: 'p', doc: x.id, fid: 'k:' + x.id, lid: x.lid, la: x.la, lo: x.lo, fn: `${clean(x.from || '?')} (gracz)`, g: x.g, per: x.per, days: x.days, price: x.price, t0, done: {}, st: 'on', ck: 0 });
      addNews(S, `📄 Przyjęto kontrakt gracza ${clean(x.from || '?')}: ${uq(x.per, x.g)} ${G[x.g].n} dziennie przez ${x.days} dni do ${LOC[x.lid].n}`); toast('Kontrakt przyjęty — zielony punkt na mapie');
      $('modal').hidden = true; save(); render(true); })
    .catch(() => { ui.bzArm = null; toast('Nie udało się przyjąć kontraktu (sprawdź reguły Firestore)'); });
}
function ktDests() { // moje składy, do których można zamówić towar: magazyny (każdy towar) i zakłady (ich surowce)
  const out = [];
  for (const lid in S.L) for (const st of stores(S.L[lid])) {
    if (st.k === 'm') out.push({ lid, sid: st.id, n: `${st.n} (${LOC[lid].n})`, gs: GK, pos: stPos(lid, st) });
    else if (st.k === 'b' && B[st.o.t] && Object.keys(B[st.o.t].in || {}).length) out.push({ lid, sid: st.id, n: `${B[st.o.t].n} (${LOC[lid].n})`, gs: Object.keys(B[st.o.t].in), pos: stPos(lid, st) });
  }
  return out;
}
function ktNewSheet() { // wystawienie kontraktu (zapotrzebowanie)
  const N = ui.ktN || (ui.ktN = {}), ds = ktDests(), m = $('modal');
  if (!ds.find(x => x.sid === N.sid && x.lid === N.lid)) { N.sid = ds[0] && ds[0].sid; N.lid = ds[0] && ds[0].lid; }
  const de = ds.find(x => x.sid === N.sid && x.lid === N.lid);
  if (de && !de.gs.includes(N.g)) N.g = de.gs[0];
  const base = de && N.g ? lBase(S, de.lid, N.g) : 0, c = de ? curOf(de.lid) : homeCur();
  if (de && N.g && N.pr == null) N.pr = String(Math.round(base * 1.1 * rate(c) * 100) / 100);
  N.per = N.per ?? '10'; N.days = N.days ?? 5;
  const per = +String(N.per).replace(',', '.') || 0, pr = (+String(N.pr).replace(',', '.') || 0) / rate(c), tot = per * N.days * pr;
  m.hidden = false;
  m.innerHTML = `<div class="sheet bzDet ktNew"><div class="row"><b class="grow" style="font-size:19px">Dodaj kontrakt</b><button class="btn s" data-a="close">Zamknij</button></div>
    <div class="mut small" style="margin:4px 0 8px">Inni gracze zobaczą Twoje zapotrzebowanie na kontrakty.xyx. Cała kwota zostaje zablokowana — dowożący dostaje zapłatę automatycznie przy każdej dostawie, a resztę odzyskasz na koniec.</div>
    ${!ds.length ? '<div class="warn">Potrzebujesz magazynu albo zakładu, który zużywa surowce.</div>' : `
    <label class="f">Dokąd</label><select data-in="ktD">${ds.map(x => `<option value="${x.lid}|${x.sid}" ${x === de ? 'selected' : ''}>${esc(x.n)}</option>`).join('')}</select>
    <label class="f">Towar</label><select data-in="ktG">${de.gs.filter(g => G[g]).map(g => `<option value="${g}" ${g === N.g ? 'selected' : ''}>${G[g].n}</option>`).join('')}</select>
    <div class="row" style="gap:10px"><div class="grow"><label class="f">Ile dziennie (${G[N.g] ? G[N.g].u : ''})</label><input type="number" inputmode="decimal" min="0.1" step="any" data-in="ktPer" value="${esc(N.per)}"></div>
      <div style="width:110px"><label class="f">Ile dni</label><select data-in="ktDays">${Array.from({ length: 14 }, (_, i) => i + 1).map(n => `<option value="${n}" ${n === +N.days ? 'selected' : ''}>${n}</option>`).join('')}</select></div></div>
    <label class="f">Cena (${c}/${G[N.g] ? G[N.g].u : ''})</label><input type="number" inputmode="decimal" min="0.01" step="any" data-in="ktPr" value="${esc(N.pr)}">
    <div class="mut small" style="margin-top:4px">Rynkowo ok. ${mL(base, de.lid)} — wyższa cena szybciej znajdzie chętnego.</div>
    <div class="bzInfoBox">Zablokujesz <b>${mL(tot, de.lid)}</b> (${uq(per, N.g)} × ${N.days} dni × ${mL(pr, de.lid)}). ${canL(de.lid, tot) ? '' : `<span class="neg">Masz za mało ${c}.</span>`}</div>
    <div class="btns"><button class="btn p" style="flex:1;min-height:50px" data-a="ktPost" ${per > 0 && pr > 0 && canL(de.lid, tot) ? '' : 'disabled'}>Opublikuj kontrakt</button></div>`}
  </div>`;
}
function ktPost() {
  const N = ui.ktN, de = N && ktDests().find(x => x.sid === N.sid && x.lid === N.lid); if (!de || !DB || !USER || !G[N.g]) return;
  const c = curOf(de.lid), per = +String(N.per).replace(',', '.'), pr = +String(N.pr).replace(',', '.') / rate(c), days = +N.days, tot = Math.round(per * days * pr * 100) / 100;
  if (!(per > 0 && pr > 0 && days > 0)) { toast('Uzupełnij ilość i cenę'); return; } if (!canL(de.lid, tot)) { toast(`Za mało ${c}`); return; }
  payC(S, c, tot); save();
  const doc = { uid: USER.uid, from: clean(S.name), col: S.color, lid: de.lid, sid: de.sid, la: de.pos[0], lo: de.pos[1], dn: de.n, g: N.g, per, days, price: pr, tot, paid: 0, done: {}, st: 'open', ts: Date.now(), tg: S.clock };
  $('modal').hidden = true;
  DB.collection('kontrakty').add(doc).then(() => { addNews(S, `📄 Wystawiono kontrakt: ${uq(per, N.g)} ${G[N.g].n} dziennie przez ${days} dni do ${LOC[de.lid].n} — zablokowano ${mL(tot, de.lid)}`); toast('Kontrakt opublikowany'); ui.ktN = null; ui.ktC = 'post'; save(); render(true); })
    .catch(() => { earnC(S, c, tot); save(); render(true); toast('Nie udało się opublikować (sprawdź reguły Firestore)'); });
}
// ----- strona kontrakty.xyx -----
const KTCAT = [['all', 'Wszystkie', '📄'], ['ai', 'Od firm', '🏭'], ['pl', 'Od graczy', '👤'], ['mine', 'Moje towary', '🌾'], ['on', 'Przyjęte', '✅'], ['post', 'Moje zlecenia', '📝']];
function ktAi() { // oferty firm wokół Twoich miejscowości (szeroko)
  const own = Object.keys(S.L).length ? Object.keys(S.L) : [S.hl], key = own.join(',') + '|' + Math.floor(S.clock / HOUR);
  if (ui.ktAiK === key) return ui.ktAiV;
  const towns = [...new Set(own.flatMap(id => [id, ...vehDests(id).slice(0, 30)]))].slice(0, 140);
  ui.ktAiK = key; return ui.ktAiV = towns.flatMap(offersOf);
}
function ktMyGoods() { const g = new Set(); for (const lid in S.L) { for (const b of S.L[lid].bld) if (B[b.t]) Object.keys(B[b.t].out).forEach(k => g.add(k)); for (const st of stores(S.L[lid])) for (const k in st.inv) if (st.inv[k] > .01) g.add(k); } return g; }
function ktList() {
  const me = USER && USER.uid, cat = ui.ktC || 'all', q = (ui.ktQ || '').trim().toLowerCase(), taken = new Set((S.ct || []).map(c => c.id)), hqs = Object.keys(S.L).length ? Object.keys(S.L) : [S.hl];
  const dist = lid => Math.min(...hqs.map(h => km(h, lid)));
  let it;
  if (cat === 'on') it = (S.ct || []).filter(c => c.st === 'on' && LOC[c.lid]).map(c => ({ ...c, src: c.kind === 'p' ? 'pl' : 'ai', on: 1 }));
  else if (cat === 'post') it = KT.filter(x => x.uid === me && LOC[x.lid]).map(x => ({ ...x, src: 'pl', fn: x.from, post: 1 }));
  else {
    it = [...ktAi().filter(o => !taken.has(o.id)).map(o => ({ ...o, src: 'ai' })), ...KT.filter(x => x.st === 'open' && x.uid !== me && LOC[x.lid] && G[x.g]).map(x => ({ ...x, src: 'pl', fn: x.from, from: x.tg, until: null }))];
    if (cat === 'ai' || cat === 'pl') it = it.filter(x => x.src === cat);
    if (cat === 'mine') { const mg = ktMyGoods(); it = it.filter(x => mg.has(x.g)); }
  }
  if (q) it = it.filter(x => [x.fn, LOC[x.lid].n, G[x.g] && G[x.g].n].some(t => t && String(t).toLowerCase().includes(q)));
  for (const x of it) { x.km = dist(x.lid); x.val = x.per * x.days * x.price; x.prem = x.price / Math.max(1e-9, lBase(S, x.lid, x.g)) - 1; }
  const so = ui.ktS || 'prem';
  return it.sort(so === 'val' ? (a, b) => b.val - a.val : so === 'near' ? (a, b) => a.km - b.km : so === 'exp' ? (a, b) => (a.until || 9e15) - (b.until || 9e15) : (a, b) => b.prem - a.prem);
}
function ktRow(x) {
  const prem = Math.round(x.prem * 100), dd = x.on ? Math.max(0, Math.min(cDay(S, x), x.days - 1)) : 0, dn = x.on ? (x.done[dd] || 0) : x.post ? Object.values(x.done || {}).reduce((a, b) => a + b, 0) : 0;
  return `<div class="ktC" data-a="ktOpen" data-id="${esc(x.id)}" data-s="${x.on ? 'on' : x.post ? 'post' : x.src}" role="button" tabindex="0"><span class="ktI">${gIc(x.g)}</span>
    <div class="grow"><b>${G[x.g].n} · ${uq(x.per, x.g)}/dzień × ${x.days} ${pl(x.days, 'dzień', 'dni', 'dni')}</b>
      <small>${x.src === 'pl' ? '👤 ' : ''}${esc(x.fn)} · ${esc(LOC[x.lid].n)} · ${x.km < 1 ? 'u Ciebie' : kmTxt(x.km)}</small>
      <small>${x.on ? `<span class="pos">dziś ${uq(dn, x.g)} z ${uq(x.per, x.g)} · dzień ${dd + 1}/${x.days}</span>` : x.post ? `${x.st === 'open' ? 'czeka na chętnego' : x.st === 'on' ? `realizuje: ${esc(x.takerName || '?')} · dostarczono ${uq(dn, x.g)}` : 'zakończony'}` : x.until ? `${S.clock - x.from < HOUR ? '<span class="ctNew">nowa</span> ' : ''}wygasa za ${durTxt(Math.max(0, x.until - S.clock))}` : 'od gracza · bez limitu czasu'}</small></div>
    <div class="ktP"><b>${mL(x.price, x.lid)}<span class="ktU">/${G[x.g].u}</span></b>${prem ? `<small class="${prem > 0 ? 'pos' : 'neg'}">${prem > 0 ? '+' : ''}${prem}% rynek</small>` : ''}<small>${mH(x.val)}</small></div></div>`;
}
const ktCntTxt = n => `${n.toLocaleString('pl-PL')} ${pl(n, 'kontrakt', 'kontrakty', 'kontraktów')}`;
function vKontraktySite() {
  if (DB && !ui.ktUnsub) listenKt();
  const cat = ui.ktC || 'all', it = ktList(), me = USER && USER.uid;
  let h = `<div class="bzTop"><div class="bzLogo">kontrakty<span>.xyx</span></div>${me && DB ? '<button class="bzAdd" data-a="ktNew">+ Dodaj kontrakt</button>' : ''}</div>`;
  if (!me || !DB) h += `<div class="bzNote">Kontrakty graczy działają po zalogowaniu.</div>`;
  { const a = (S.xk || []).filter(x => x.st === 'open' || x.st === 'on').length, un = xkUn(); h += `<button class="bzNote ai xkLink" data-a="xkList">🤝 Kontrakty z firmami — sprzedaż, eksport, zakup z negocjacjami${a ? ` · ${a} aktywnych` : ''}${un ? ` · <b>${un} nowych wiadomości</b>` : ''} ›</button>`; }
  h += `<label class="bzSearch"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 3a7 7 0 0 1 5.6 11.2l5.1 5.1-1.4 1.4-5.1-5.1A7 7 0 1 1 10 3Zm0 2a5 5 0 1 0 0 10 5 5 0 0 0 0-10Z"/></svg><input data-kq placeholder="Szukaj: towar, miasto, firma" value="${esc(ui.ktQ || '')}" enterkeyhint="search"></label>
    <div class="bzCats">${KTCAT.map(([id, n, i]) => `<button class="${id === cat ? 'on' : ''}" data-a="ktC" data-v="${id}"><i>${i}</i><span>${n}</span></button>`).join('')}</div>
    <div class="bzBar"><b id="ktCnt">${ktCntTxt(it.length)}</b>${['on', 'post'].includes(cat) ? '' : `<select data-in="ktS" aria-label="Sortuj">${[['prem', 'Najlepsza cena'], ['val', 'Największa wartość'], ['near', 'Najbliżej'], ['exp', 'Wygasa wkrótce']].map(([k, n]) => `<option value="${k}" ${k === (ui.ktS || 'prem') ? 'selected' : ''}>${n}</option>`).join('')}</select>`}</div>
    ${cat === 'on' ? `<div class="bzNote ai">Przyjęte: ${(S.ct || []).filter(c => c.st === 'on').length}/${CT_MAX}. Kontrakty firm mają karę 25% za brak dostawy, kontrakty graczy — nie.</div>` : ''}
    <div id="ktRes" class="ktL">${it.length ? it.slice(0, (ui.ktMore || 1) * 40).map(ktRow).join('') : `<div class="bzEmpty"><b>${cat === 'post' ? 'Nie masz wystawionych kontraktów' : cat === 'on' ? 'Nie masz przyjętych kontraktów' : 'Brak kontraktów'}</b>${cat === 'post' && me ? '<button class="btn p s" data-a="ktNew">Dodaj kontrakt</button>' : ''}</div>`}</div>
    ${it.length > (ui.ktMore || 1) * 40 ? `<button class="btn" style="width:100%;margin-top:8px" data-a="ktMore">Pokaż więcej (${it.length - (ui.ktMore || 1) * 40})</button>` : ''}`;
  return h;
}
function ktOpen(id, s) { // strona kontraktu
  const m = $('modal'), me = USER && USER.uid;
  const x = s === 'on' ? (S.ct || []).find(c => c.id === id) : s === 'pl' || s === 'post' ? (() => { const k = KT.find(k => k.id === id); return k && { ...k, src: 'pl', fn: k.from }; })() : ktAi().find(o => o.id === id);
  if (!x || !LOC[x.lid]) { m.hidden = true; toast('Kontrakt nieaktualny'); return; }
  const base = lBase(S, x.lid, x.g), prem = Math.round((x.price / base - 1) * 100), w = G[x.g].w, tn = x.per * w, val = x.per * x.days * x.price, arm = ui.bzArm === id, full = (S.ct || []).filter(c => c.st === 'on').length >= CT_MAX;
  const hqs = Object.keys(S.L).length ? Object.keys(S.L) : [S.hl], near = hqs.sort((a, b) => km(a, x.lid) - km(b, x.lid))[0], dk = km(near, x.lid);
  const isP = s === 'pl' || s === 'post' || x.kind === 'p';
  let act = '';
  if (s === 'on') act = `<button class="btn p bzBuy" data-a="ctSend" data-id="${esc(x.id)}">🚚 Wyślij towar</button><button class="btn" data-a="ctGrp" data-id="${esc(x.id)}">👥 Przydziel grupie</button><button class="btn" data-a="ctDrop" data-id="${esc(x.id)}">${x.kind === 'p' ? 'Oddaj' : 'Zerwij'}</button>`;
  else if (s === 'post') act = x.st === 'open' ? `<button class="btn" data-a="ktDel" data-id="${esc(x.id)}">${arm ? 'Na pewno wycofać? (zwrot całej kwoty)' : 'Wycofaj kontrakt'}</button>` : `<button class="btn" data-a="ktDel" data-id="${esc(x.id)}">${arm ? 'Zakończyć teraz? Wykonawca straci resztę dostaw' : 'Zakończ i rozlicz'}</button>`;
  else if (isP && x.uid === me) act = '';
  else act = `<button class="btn p bzBuy" data-a="${isP ? 'ktAcc' : 'ctAcc2'}" data-id="${esc(x.id)}" ${full ? 'disabled' : ''}>${full ? `Masz już ${CT_MAX} kontraktów` : arm ? 'Potwierdź przyjęcie' : 'Przyjmij kontrakt'}</button>`;
  const vans = Math.max(1, Math.ceil(tn / 25));
  m.hidden = false;
  m.innerHTML = `<div class="sheet bzDet"><div class="row bzCrumb"><span class="grow">kontrakty › ${isP ? 'od gracza' : 'od firmy'}</span><button class="btn s" data-a="close">Zamknij</button></div>
    <div class="ktHero"><span>${gIc(x.g)}</span><div><b>${G[x.g].n}</b><small>${uq(x.per, x.g)} dziennie · ${x.days} ${pl(x.days, 'dzień', 'dni', 'dni')}</small></div></div>
    <h1 class="bzH">${esc(x.fn)}</h1>
    <div class="bzPrice">${mL(x.price, x.lid)}<small style="font-size:16px;color:var(--mut)"> /${G[x.g].u}</small></div>
    <div class="bzCheck ${prem >= 10 ? 'good' : prem < 0 ? 'high' : 'ok'}"><b>${prem >= 0 ? '+' : ''}${prem}% względem ceny rynkowej</b><span>Rynkowo ok. ${mL(base, x.lid)}/${G[x.g].u} · cały kontrakt ${mL(val, x.lid)}</span></div>
    ${s === 'on' && x.st === 'on' ? ctServTxt(x) : ''}<div class="btns bzAct">${act}</div>
    <h3>Parametry</h3><div class="bzParams">${[['Dziennie', G[x.g].u === 't' ? uq(x.per, x.g) : `${uq(x.per, x.g)} (${qty(tn)} t)`], ['Czas', `${x.days} ${pl(x.days, 'dzień', 'dni', 'dni')}`], ['Kara za brak', isP ? 'brak' : '25% wartości braku'], ['Transport', `ok. ${vans} ${pl(vans, 'kurs TIR-em', 'kursy TIR-em', 'kursów TIR-em')} dziennie`],
      ['Dokąd', `${isP ? esc(x.dn || LOC[x.lid].n) : esc(LOC[x.lid].n)}`], ['Odległość', dk < 1 ? 'w Twojej miejscowości' : `${kmTxt(dk)} od ${esc(LOC[near].n)}`]].map(([a, b]) => `<span><i>${a}</i>${b}</span>`).join('')}</div>
    ${s === 'post' ? `<h3>Rozliczenie</h3><div class="bzDesc">${x.st === 'open' ? 'Czeka na chętnego. Zablokowano ' + mL(x.tot, x.lid) + '.' : `Realizuje: <b>${esc(x.takerName || '?')}</b> · dostarczono ${uq(Object.values(x.done || {}).reduce((a, b) => a + b, 0), x.g)} · zapłacono ${mL(x.paid || 0, x.lid)} z ${mL(x.tot, x.lid)}.`}</div>` : ''}
    <div class="bzSeller"><span class="bzAv" style="background:${esc(isP ? x.col || '#7d8a99' : '#546E7A')}">${isP ? esc(String(x.fn || '?').slice(0, 1).toUpperCase()) : '🏭'}</span><div class="grow"><b>${esc(x.fn)}</b><div class="mut small">${isP ? 'gracz — zapłata z zablokowanej kwoty przy każdej dostawie' : 'firma — płaci przy dostawie'}</div></div></div>
  </div>`;
}
// ===== DOTACJE od państwa =====
const GRANTS = {
  agro: { n: 'Rozwój rolnictwa', d: 'farmy, plantacje, leśnictwo, hodowle i paszarnie', pct: .3, max: 300000, deps: ['uprawa', 'hodowla', 'pasza', 'lesn'] },
  przem: { n: 'Inwestycje w przemysł', d: 'fabryki i przetwórnie', pct: .25, max: 500000, deps: ['drzew', 'metal', 'plast', 'chem', 'papier', 'tekst', 'odziez', 'mieso', 'spoz', 'alko', 'slod', 'elektr', 'mech'] },
  wydob: { n: 'Wydobycie i surowce', d: 'kopalnie i wydobycie', pct: .2, max: 400000, deps: ['wydob'] },
  sse: { n: 'Specjalna strefa ekonomiczna', d: 'podatek od sprzedaży o połowę niższy przez 7 dni gry w całym regionie strefy', sse: true },
};
const GMUL = [.8, 1, 1.4], GBUD = [600000, 900000, 1400000], GCOND = 10; // mnożnik i budżet na sezon wg zamożności kraju; dni pracy zakładu po dotacji
const isSSE = rg => rg >= 0 && hashS('sse' + rg) % 4 === 0;
const sseOn = (s, rg) => !!s && (s.sse || []).some(x => x.rg === rg && x.until > s.clock);
const grS = s => s.gr || (s.gr = { apps: [], used: {}, done: {}, n: 0 });
const gKey = (s, cc, pid) => `${cc}:${pid}:${s.season}`;
const gBudLeft = (s, cc) => GBUD[tierOf(cc)] - (grS(s).used[cc + ':' + s.season] || 0);
const gAmt = (s, pid, cc, b) => Math.min(GRANTS[pid].max * GMUL[tierOf(cc)], GRANTS[pid].pct * GMUL[tierOf(cc)] * cumCost(b.t, b.l), gBudLeft(s, cc));
function grantApply(s, pid, lid, bid) {
  const G0 = GRANTS[pid], l = LOC[lid]; if (!G0 || !l) return;
  const R = grS(s), cc = l.cc, key = gKey(s, cc, pid); if (R.done[key]) { toast('Ten program już wykorzystany w tym sezonie'); return; }
  const first = !(R.n > 0) && !R.apps.length;
  let amt = 0, b = null;
  if (G0.sse) { if (!isSSE(l.rg)) return; }
  else { b = (s.L[lid] || { bld: [] }).bld.find(x => x.id == bid); if (!b || b.gr || !G0.deps.includes(B[b.t].d)) return; amt = gAmt(s, pid, cc, b); if (amt < 100) { toast('Budżet programu w tym kraju się wyczerpał'); return; } b.gr = 1; }
  R.done[key] = 1; R.used[cc + ':' + s.season] = (R.used[cc + ':' + s.season] || 0) + amt;
  const a = { id: s.nid++, pid, cc, lid, bid: b ? b.id : null, rg: l.rg, amt, t0: s.clock, st: 'wait' };
  R.apps.unshift(a); R.apps.length = Math.min(R.apps.length, 20);
  if (first) grantPay(s, a, true); else addNews(s, `📝 Wniosek o dotację „${G0.n}” złożony (${l.n}). Decyzja za dobę gry.`);
}
function grantPay(s, a, first) {
  const G0 = GRANTS[a.pid]; grS(s).n++;
  if (G0.sse) { (s.sse = s.sse || []).push({ rg: a.rg, until: s.clock + 7 * DAY }); a.st = 'done'; addNews(s, `🏛️ Specjalna strefa ekonomiczna: region ${rName(LOC[a.lid])} — podatek od sprzedaży o połowę niższy przez 7 dni gry.`); return; }
  earnC(s, curOf(a.lid), a.amt); fin(s, 'dot', a.amt);
  if (first) { a.st = 'done'; addNews(s, `🏛️ Pierwsza dotacja „${G0.n}”: ${mL(a.amt, a.lid)} — wypłacona od razu, bez warunków.`); }
  else { a.st = 'cond'; a.until = s.clock + GCOND * DAY; addNews(s, `🏛️ Dotacja „${G0.n}”: ${mL(a.amt, a.lid)}. Warunek: zakład musi pracować przez ${GCOND} dni gry, inaczej zwrot.`); }
}
function grantTick(s) { // co godzinę: decyzje i pilnowanie warunku
  const R = s.gr; if (!R) return; const zzz = asleep(s);
  for (const a of R.apps) {
    if (zzz && a.st === 'cond') { a.until += HOUR; continue; } // fabryki uśpione: odliczanie warunku dotacji stoi
    if (a.st === 'wait' && s.clock >= a.t0 + DAY - 1e3) grantPay(s, a, false);
    else if (a.st === 'cond') {
      const b = s.L[a.lid] && s.L[a.lid].bld.find(x => x.id === a.bid);
      if (!b || b.off) { payC(s, curOf(a.lid), a.amt); fin(s, 'dot', -a.amt); a.st = 'back'; s.cr = Math.max(0, (s.cr ?? 60) - 5); addNews(s, `🏛️ Zwrot dotacji ${mL(a.amt, a.lid)}: zakład ${b ? 'zatrzymany' : 'zniknął'} przed końcem warunku.`); }
      else if (s.clock >= a.until) { a.st = 'done'; addNews(s, `🏛️ Warunek dotacji spełniony — ${B[b.t].n} (${LOC[a.lid].n}). Dotacja zostaje.`); }
    }
  }
  if (s.sse) s.sse = s.sse.filter(x => x.until > s.clock);
}
// ===== widoki: Bank i Dotacje (w zakładce Firma) =====
function vBank() {
  const g = crGrade(S), d = debt(S), ccs = myCCs(S), cc = ccs.includes(ui.lcc) ? ui.lcc : LOC[S.hl].cc, k = LOAN[ui.lk] ? ui.lk : 'rat', lid = ccLid(S, cc) || S.hl, mx = loanMax(S, k), r = loanR(S, k, cc);
  ui.la = clamp(ui.la ?? Math.round(mx / 2), 0, mx);
  let h = `<div class="card bank"><div class="row"><span class="grade g${g}">${g}</span><div class="grow"><b>Ocena kredytowa</b><div class="mut small">Rośnie, gdy spłacasz w terminie; spada za zaległości. Od niej zależy limit i oprocentowanie.</div></div></div>
    <div class="row" style="margin-top:10px"><span class="grow mut">Zadłużenie</span><b class="${d > 0 ? 'neg' : ''}">${mH(d)}</b></div></div>`;
  h += `<h2>Twoje kredyty (${(S.loans || []).length})</h2>`;
  h += (S.loans || []).map(l => { const n = lAheadN(l), po = loanPayoff(S, l), c = curOf(l.lid), due = l.k === 'obr' ? `spłata całości za ${durTxt(Math.max(0, l.t0 + l.days * DAY - S.clock))}: ${mL(l.left, l.lid)}`
      : n ? `<span class="pos">opłacone z góry: ${n} ${pl(n, 'rata', 'raty', 'rat')}</span> · następna za ${durTxt(nextDayMs(S) + n * DAY)}`
      : `rata ${mL(Math.max(0, loanDue(S, l) - (l.ahead || 0)), l.lid)} za ${durTxt(nextDayMs(S))}${(l.ahead || 0) > .5 ? ` (nadpłata ${mL(l.ahead, l.lid)})` : ''}`;
    const mx = Math.max(0, Math.min(l.left, wal(S, c) / rate(c))), open = ui.lp === l.id, v = clamp(ui.lpv ?? 0, 0, mx);
    return `<div class="card loan"><div class="row"><b class="grow">${flag(l.cc)} ${LOAN[l.k].n}</b><span class="mut small">${Math.round(l.r * 100)}% · ${mL(l.amt, l.lid)}</span></div>
      <div class="bar"><i style="width:${clamp(1 - l.left / l.tot, 0, 1) * 100}%"></i></div>
      <div class="row small" style="margin-top:6px"><span class="grow mut">${due}</span><span>zostało ${mL(l.left, l.lid)}</span></div>
      ${l.miss ? `<div class="warn">Zaległe raty: ${l.miss}/3 — przy trzeciej komornik zabierze towar, potem pojazdy i działki. Doładuj ${curOf(l.lid)} w kantorze (Rynek).</div>` : ''}
      <div class="btns"><button class="btn s ${open ? 'on' : 'g'}" data-a="lpOpen" data-id="${l.id}" ${mx >= 1 ? '' : 'disabled'}>${open ? 'Zwiń' : 'Wpłać kwotę'}</button><button class="btn s" data-a="loanPay" data-id="${l.id}" ${canC(S, c, po) ? '' : 'disabled'}>Spłać całość — ${mL(po, l.lid)}</button></div>
      ${open ? `<div class="lpay">${l.k === 'obr' ? '' : `<div class="chips">${[1, 2, 3, 5, 10].filter(k => k * l.tot / l.days <= mx + 1).map(k => `<button data-a="lpSet" data-id="${l.id}" data-v="${k}">${k} ${pl(k, 'rata', 'raty', 'rat')}</button>`).join('')}<button data-a="lpSet" data-id="${l.id}" data-v="max">Max</button></div>`}
        <div class="qty"><input type="range" min="0" max="${Math.floor(mx)}" step="${Math.max(1, Math.round(mx / 200))}" value="${Math.round(v)}" data-in="lpA" data-id="${l.id}" style="--p:${mx ? v / mx * 100 : 0}%"><span class="qv" id="lpV">${mL(v, l.lid)}</span></div>
        <div class="mut small" id="lpInfo">${lpInfo(l, v)}</div>
        <div class="btns"><button class="btn p" style="flex:1" data-a="lpGo" data-id="${l.id}" ${v >= 1 ? '' : 'disabled'}>Wpłać</button></div></div>` : ''}</div>`; }).join('') || '<div class="card mut small">Nie masz kredytów.</div>';
  h += `<h2>Weź kredyt</h2><div class="card"><div class="chips">${Object.entries(LOAN).filter(([, x]) => !x.hid).map(([id, x]) => `<button class="${id === k ? 'on' : ''}" data-a="lk" data-v="${id}">${x.n}</button>`).join('')}</div>
    <div class="mut small" style="margin:-2px 0 8px">${LOAN[k].d}.</div>
    ${ccs.length > 1 ? `<label class="f">Bank w kraju (waluta kredytu)</label><div class="chips">${ccs.map(c => `<button class="${c === cc ? 'on' : ''}" data-a="lcc" data-v="${c}">${flag(c)} ${esc(cName(c))} <small>${curOfCC(c)}</small></button>`).join('')}</div>` : ''}
    ${mx < 1 ? `<div class="warn">${g === 'E' ? 'Przy ocenie E bank nie udziela kredytów. Spłać zaległości, żeby ocena wzrosła.' : k === 'inw' ? 'Brak zabezpieczenia: kredyt inwestycyjny to do 50% wartości Twoich zakładów i działek.' : 'Limit wykorzystany.'}</div>` :
    `<label class="f">Kwota (limit ${mL(mx, lid)})</label><div class="qty"><input type="range" min="0" max="${Math.floor(mx)}" step="${Math.max(1, Math.round(mx / 200))}" value="${Math.round(ui.la)}" data-in="loanAmt" style="--p:${mx ? ui.la / mx * 100 : 0}%"><span class="qv" id="loanV">${mL(ui.la, lid)}</span></div>
    <div class="sum" style="margin-top:10px"><div><span>Oprocentowanie</span><b>${(r * 100).toFixed(1).replace('.', ',')}%</b></div><div><span>Do oddania</span><b id="loanTot">${mL(ui.la * (1 + r), lid)}</b></div>
      <div class="res"><span>${k === 'obr' ? `Spłata za ${LOAN[k].days} dni gry` : `Rata raz na dobę (${LOAN[k].days} dni)`}</span><b id="loanRata">${mL(k === 'obr' ? ui.la * (1 + r) : ui.la * (1 + r) / LOAN[k].days, lid)}</b></div></div>
    <button class="btn p go" data-a="loanTake" ${ui.la >= 1 ? '' : 'disabled'}>🏦 Weź kredyt</button>`}</div>
    <div class="mut small" style="margin-top:6px">Brak pieniędzy na ratę: kara 10% raty i spadek oceny. Po 3 niezapłaconych ratach komornik zabiera towar, potem pojazdy, a na końcu działki z zakładami — wszystko trafia na licytację, którą mogą kupić inni gracze.</div>`;
  return h;
}
function lpInfo(l, v) { // podgląd wpłaty na kredyt
  if (!(v >= 1)) return l.k === 'obr' ? 'Wpłata zmniejszy kwotę do oddania na koniec.' : 'Wpłata opłaca kolejne raty z góry — zapłacisz dwie raty, to następna dopiero za dwa dni.';
  if (v >= loanPayoff(S, l) - .5) return `To wystarczy na spłatę całości — zapłacisz ${mL(loanPayoff(S, l), l.lid)} (bez odsetek za niewykorzystany czas).`;
  if (l.k === 'obr') return `Zostanie do oddania ${mL(l.left - v, l.lid)} — termin bez zmian.`;
  const pc = Math.min(v, l.pen || 0), a2 = (l.ahead || 0) + v - pc, inst = l.tot / l.days, n = Math.floor((a2 + .01) / inst);
  return (pc > 0 ? `Najpierw kary: ${mL(pc, l.lid)}. ` : '') + (n ? `Opłacisz z góry ${n} ${pl(n, 'ratę', 'raty', 'rat')} — następna rata za ${durTxt(nextDayMs(S) + n * DAY)}.` : `Najbliższa rata spadnie do ${mL(inst - a2, l.lid)}.`) + ` Zostanie ${mL(l.left - v, l.lid)}.`;
}
function vDot() {
  const R = grS(S), first = !(R.n > 0) && !R.apps.length, STT = { wait: 'decyzja za', cond: 'zakład musi pracować jeszcze', done: 'zakończona', back: 'zwrócona' };
  let h = first ? `<div class="card hint">🎁 Pierwsza dotacja jest wypłacana od razu i bez warunku pracy zakładu.</div>` : '';
  if (R.apps.length) h += `<h2>Twoje wnioski</h2><div class="card">${R.apps.slice(0, 8).map(a => { const G0 = GRANTS[a.pid], b = a.bid && S.L[a.lid] && S.L[a.lid].bld.find(x => x.id === a.bid);
    return `<div class="row news"><span class="grow"><b>${G0.n}</b> · ${esc(LOC[a.lid].n)}${b ? ` · ${B[b.t].n}` : ''}<br><span class="mut small">${STT[a.st]}${a.st === 'wait' ? ' ' + durTxt(a.t0 + DAY - S.clock) : a.st === 'cond' ? ` ${durTxt(a.until - S.clock)} — nie zatrzymuj go` : ''}</span></span><b class="${a.st === 'back' ? 'neg' : 'pos'}">${G0.sse ? 'strefa' : mL(a.amt, a.lid)}</b></div>`; }).join('')}</div>`;
  for (const cc of myCCs(S)) {
    const left = gBudLeft(S, cc), tier = tierOf(cc);
    h += `<h2>${flag(cc)} ${esc(cName(cc))} <span class="mut small" style="font-family:Barlow;font-weight:500">budżet na sezon ${S.season}: ${mH(Math.max(0, left))}</span></h2>`;
    for (const [pid, G0] of Object.entries(GRANTS)) {
      const used = R.done[gKey(S, cc, pid)];
      let rows = '';
      if (!used) {
        if (G0.sse) {
          const towns = Object.keys(S.L).filter(l => LOC[l].cc === cc && isSSE(LOC[l].rg)), seen = new Set();
          rows = towns.filter(l => !seen.has(LOC[l].rg) && seen.add(LOC[l].rg)).map(l => `<div class="row pit"><span class="grow small">Region ${esc(rName(LOC[l]))}${sseOn(S, LOC[l].rg) ? ' <span class="pos">· strefa działa</span>' : ''}</span><button class="btn s g" data-a="grApply" data-p="sse" data-l="${l}">Złóż wniosek</button></div>`).join('')
            || '<div class="mut small">Żadna z Twoich miejscowości w tym kraju nie leży w strefie.</div>';
        } else {
          const el = Object.keys(S.L).filter(l => LOC[l].cc === cc).flatMap(l => S.L[l].bld.filter(b => !b.gr && G0.deps.includes(B[b.t].d)).map(b => [l, b])).sort((a, b) => cumCost(b[1].t, b[1].l) - cumCost(a[1].t, a[1].l)).slice(0, 6);
          rows = el.map(([l, b]) => { const amt = gAmt(S, pid, cc, b); return `<div class="row pit"><span class="grow small">${B[b.t].n} poz. ${b.l} · ${esc(LOC[l].n)}</span><button class="btn s g" data-a="grApply" data-p="${pid}" data-l="${l}" data-id="${b.id}" ${amt >= 100 ? '' : 'disabled'}>${first ? 'Weź' : 'Wniosek'} — ${mL(Math.max(0, amt), l)}</button></div>`; }).join('')
            || '<div class="mut small">Nie masz tu zakładu z tej branży (albo już dostał dotację).</div>';
        }
      }
      h += `<div class="card"><div class="row"><b class="grow">${G0.n}</b>${G0.sse ? '' : `<span class="mut small">${Math.round(G0.pct * GMUL[tier] * 100)}% kosztu, do ${mH(G0.max * GMUL[tier])}</span>`}</div>
        <div class="mut small" style="margin:2px 0 6px">${G0.d}</div>${used ? '<div class="mut small">Wykorzystany w tym sezonie.</div>' : rows}</div>`;
    }
  }
  h += `<div class="mut small">Wniosek rozpatrywany jest przez dobę gry. Każdy program raz na sezon w danym kraju. Po dotacji zakład musi pracować ${GCOND} dni gry — zatrzymanie albo utrata zakładu oznacza zwrot. W biednych krajach dotacje są większe.</div>`;
  return h;
}
// ===== powiadomienia (Android): planowane, gdy wychodzisz z gry; kasowane, gdy wracasz =====
const LN = () => !IS_WEB() && window.Capacitor && Capacitor.Plugins && Capacitor.Plugins.LocalNotifications;
const g2r = gt => (gt - gNow()) / (TCFG.m === 'local' ? 1 : Math.max(1, TCFG.k || 1)); // czas gry → ms na zegarku od teraz
async function notifInit() {
  const ln = LN(); if (!ln || !S || S.notif === false) return;
  try { await ln.createChannel({ id: 'xyx', name: 'XyxWord', description: 'Firma, pojazdy, kontrakty, kredyty', importance: 4, visibility: 1 }); } catch (e) {}
  try { const p = await ln.checkPermissions(); if (p.display !== 'granted' && p.display !== 'denied') await ln.requestPermissions(); } catch (e) {}
}
async function notifClear() { const ln = LN(); if (!ln) return; try { const r = await ln.getPending(); if (r.notifications.length) await ln.cancel({ notifications: r.notifications.map(n => ({ id: n.id })) }); } catch (e) {} }
async function notifPlan() {
  const ln = LN(); if (!ln || !S || !S.setup || S.notif === false || NET.kick) return;
  await notifClear();
  const out = [], add = (id, gt, title, body) => { const ms = g2r(gt); if (!(ms > 60e3 && ms < 14 * 864e5)) return;
    out.push({ id, title, body, channelId: 'xyx', smallIcon: 'ic_stat_xyx', iconColor: '#FFB23E', schedule: { at: new Date(Date.now() + ms), allowWhileIdle: true } }); };
  if (Object.values(S.L).some(L => L.bld.some(b => !b.off))) add(1, (S.act || S.clock) + (OFFLINE_MAX_H - 1) * HOUR, '💤 Za godzinę fabryki staną', `${S.name}: prawie doba bez logowania. Wejdź do gry, żeby produkcja szła dalej.`);
  let i = 0;
  for (const u of [...S.veh, ...S.ships]) if (u.st !== 'idle' && !u.r && u.t1 && u.job !== 'pick' && i < 8) { const ship = !u.k;
    add(100 + i++, u.t1, `${u.job ? '📦' : '🚚'} ${uName(u, ship)} ${u.job ? 'dostarczył towar' : 'dojechał'}`, `${LOC[u.to] ? LOC[u.to].n + ' — ' : ''}czeka na nowy kurs.`); }
  i = 0;
  for (const c of S.ct || []) if (c.st === 'on' && i < 5) { const di = cDay(S, c), left = ctLeft(c); if (di < c.days && left > 1e-6) add(200 + i++, c.t0 + (di + 1) * DAY - 2 * HOUR, `📄 Kontrakt: ${c.fn}`, `Za 2 h koniec doby — brakuje ${uq(left, c.g)} (${G[c.g].n.toLowerCase()}). Za brak jest kara.`); }
  const nd = S.clock + nextDayMs(S); i = 0;
  for (const l of S.loans || []) { const due = l.k === 'obr' ? (l.t0 + l.days * DAY <= nd + 1e3 ? l.left : 0) : Math.max(0, Math.min(l.left + (l.ahead || 0), l.tot / l.days + (l.pen || 0)) - (l.ahead || 0));
    if (due > 1 && !canC(S, curOf(l.lid), due) && i < 3) add(300 + i++, nd - 2 * HOUR, '🏦 Brakuje na ratę kredytu', `Za 2 h rozliczenie doby — rata ${mL(due, l.lid)}. Po 3 nieopłaconych ratach wchodzi komornik.`); }
  add(400, S.clock + (SEASON_H - (S.hour % SEASON_H)) * HOUR - 2 * HOUR, '🏆 Sezon kończy się za 2 h', `${S.name}: ostatnia szansa na lepsze miejsce w rankingu.`);
  if (out.length) try { await ln.schedule({ notifications: out }); } catch (e) {}
}
document.addEventListener('visibilitychange', () => { if (document.hidden) notifPlan(); else notifClear(); });
// ===== GRUPY POJAZDÓW i harmonogram: wspólna trasa, różne trasy wg godzin, poza oknami — garaż =====
// S.vg = [{ id, n, vs: [id pojazdów], sch: [{ h0, h1, r: szablon trasy | null }] }]
const grpOf = u => (S.vg || []).find(gr => gr.vs.includes(u.id));
const clockH = s => { const d = new Date(s.clock); return d.getHours() + d.getMinutes() / 60; };
const inWin = (x, h) => x.h0 === x.h1 ? true : x.h0 < x.h1 ? h >= x.h0 && h < x.h1 : h >= x.h0 || h < x.h1; // okno może przechodzić przez północ
const slotAt = (gr, h) => gr.sch.findIndex(x => x.r && inWin(x, h));
const slotsAt = (gr, h) => gr.sch.map((x, i) => x.r && inWin(x, h) ? i : -1).filter(i => i >= 0); // wszystkie okna teraz — gdy nachodzą, pojazdy biorą zlecenia ze wszystkich
const hhmm = h => `${String(h % 24).padStart(2, '0')}:00`;
const winTxt = x => x.h0 === x.h1 ? 'całą dobę' : `${hhmm(x.h0)}–${x.h1 === 24 ? '24:00' : hhmm(x.h1)}`;
function grpRoute(gr, i, u, t = gr.sch[i].r) { // trasa pojazdu z szablonu okna (ilość do ładowności pojazdu)
  const cap = uCapG(u, false, t.g);
  return { pk: t.pk, dr: t.dr, g: t.g, want: t.wantT ? Math.min(cap, t.wantT / G[t.g].w) : cap, full: !!t.full, auto: !!t.auto, after: t.after || 'best', rt2: t.rt2, grp: gr.id, slot: i, ...(t.iq ? { iq: t.iq } : {}) };
}
const grpRoutes = (gr, i, u) => slotRq(gr.sch[i]).filter(t => t && G[t.g] && !noCarry(u, false, t.g)).map(t => grpRoute(gr, i, u, t)); // pojazd z grupy bierze tylko zlecenia, które może wozić
const rqSig = a => rqArr(a).map(rSig).join('|');
const rSig = r => r ? JSON.stringify([r.grp, r.slot, r.pk && r.pk.lid, r.pk && r.pk.id, r.dr && r.dr.lid, r.dr && r.dr.id, r.g, Math.round((r.want || 0) * 1e3), !!r.full, !!r.auto, r.after, r.iq || '']) : '';
function goHome(s, u) { // poza godzinami pracy: wraca do garażu
  const L = s.L[u.home], p = L && plots(L).find(x => x.g), b = p ? [p.la, p.lo] : [LOC[u.home].la, LOC[u.home].lo], a = u.pos || [LOC[u.at].la, LOC[u.at].lo];
  if (u.at === u.home && near(a, b)) { u.pos = b; u.wait = 'w garażu — poza godzinami pracy'; return; }
  u.wait = ''; if (!depart(s, u, false, { from: u.at, to: u.home, a, b, rt: legRt(a, b, false), job: 'home' })) u.wait = 'brak pieniędzy na powrót do garażu';
}
function grpSet(s, u, rq) { // docelowe zlecenia pojazdu: od razu, gdy stoi pusty; inaczej po skończeniu kursu
  const a = rqArr(rq), cur = rqSig(uRq(u)), sig = rqSig(a);
  if (!a.length && !u.r && u.rNext === undefined) { if (u.st === 'idle' && !u.pend && !(u.q > 0)) goHome(s, u); return; }
  if (cur === sig && u.rNext === undefined) return;
  if (u.st !== 'idle' || u.pend || u.q > 0) { if (cur === sig) delete u.rNext; else u.rNext = a.length ? a : null; return; }
  delete u.rNext; rqSet(u, a); u.wait = '';
  if (u.r) routeNext(s, u, false); else goHome(s, u);
}
function grpTick(s) { // co godzinę i po każdej zmianie grupy
  const h = clockH(s);
  if (s.iq) { const used = new Set(); for (const gr of s.vg || []) for (const x of gr.sch) for (const t of slotRq(x)) if (t.iq) used.add(t.iq); // przywozy bez trasy — usuń
    for (const v of [...s.veh, ...s.ships]) for (const t of [...uRq(v), ...rqArr(v.rNext)]) if (t && t.iq) used.add(t.iq); for (const id in s.iq) if (!used.has(id)) delete s.iq[id]; }
  const seen = new Set();
  for (const gr of s.vg || []) {
    gr.vs = gr.vs.filter(id => s.veh.some(v => v.id === id) && !seen.has(id)); gr.vs.forEach(id => seen.add(id)); // jeden pojazd — jedna grupa
    const ii = slotsAt(gr, h);
    for (const id of gr.vs) { const u = s.veh.find(v => v.id === id); grpSet(s, u, ii.length ? ii.flatMap(i => grpRoutes(gr, i, u)) : null); }
  }
}
function grpDrop(s, u) { // pojazd wychodzi z grupy (sprzedaż, ręczny kurs, koniec trasy)
  for (const gr of s.vg || []) gr.vs = gr.vs.filter(id => id !== u.id);
  delete u.rNext; for (const t of uRq(u)) { delete t.grp; delete t.slot; }
}
function grpNext(gr, s) { // następna zmiana okna (dla opisu)
  const h = clockH(s);
  for (let k = 1; k <= 24; k++) { const hh = (Math.floor(h) + k) % 24, a = slotsAt(gr, h).join(), b = slotsAt(gr, hh); if (a !== b.join()) return { at: hh, i: b.length ? b[0] : -1 }; }
  return null;
}
const rIc = t => t && t.pk && t.pk.k === 'imp' ? '🌍' : t && t.pk && (t.pk.k === 'f' || t.pk.k === 'of') ? '🛒' : t && t.dr && t.dr.k === 'st' ? '📥' : '📤'; // zakupy / przywóz do swojego składu / wywóz
const rTxt = t => t ? `${G[t.g].n} · ${stripN(t.pk)} → ${t.auto ? 'najlepszy odbiorca' : stripN(t.dr)}` : 'brak trasy';
function vGroups() { // sekcja „Grupy” w Transporcie
  const gs = S.vg || [];
  let h = `<div class="grpH"><b>Grupy pojazdów</b><button class="btn s" data-a="grpNew">+ Nowa grupa</button></div>`;
  if (!gs.length) return h + `<div class="mut small" style="margin:-4px 0 12px">Zbierz pojazdy w grupę (np. wszystkie z garażu w Seelow) i ustaw im jedną trasę albo harmonogram: inna trasa rano, inna po południu, w nocy garaż.</div>`;
  return h + gs.map(gr => { const ii = slotsAt(gr, clockH(S)), i = ii.length ? ii[0] : -1, nq = ii.reduce((a, j) => a + slotRq(gr.sch[j]).length, 0), nx = grpNext(gr, S), vs = gr.vs.map(id => S.veh.find(v => v.id === id)).filter(Boolean), mv = vs.filter(u => u.st !== 'idle').length;
    return `<button class="grpC" data-a="grpEd" data-id="${gr.id}"><span class="gi">👥</span><span class="grow"><b>${esc(gr.n)}</b><small>${vs.length} ${pl(vs.length, 'pojazd', 'pojazdy', 'pojazdów')} · ${mv} w trasie</small>
      <small class="${i >= 0 ? 'pos' : ''}">${i >= 0 ? (nq > 1 ? `teraz ${nq} ${pl(nq, 'zlecenie', 'zlecenia', 'zleceń')}${ii.length > 1 ? ` z ${ii.length} okien` : ''} — wozi to, co najbardziej potrzebne` : `teraz ${winTxt(gr.sch[i])}: ${esc(rTxt(gr.sch[i].r))}`) : 'poza godzinami pracy — garaż'}${nx ? ` · ${nx.i < 0 ? `o ${hhmm(nx.at)} do garażu` : i < 0 ? `start o ${hhmm(nx.at)}` : `o ${hhmm(nx.at)} zmiana trasy`}` : ''}</small></span><span class="mut">›</span></button>`; }).join('');
}
function grpSheet(id) { // edycja grupy: nazwa, pojazdy, harmonogram
  const gr = (S.vg || []).find(x => x.id == id), m = $('modal'); if (!gr) { m.hidden = true; return; }
  ui.grpEd = gr.id;
  const homes = [...new Set(S.veh.map(u => u.home))], fh = ui.grpF && homes.includes(ui.grpF) ? ui.grpF : null, list = S.veh.filter(u => !fh || u.home === fh);
  const curA = slotsAt(gr, clockH(S)), sh0 = !m.hidden && m.querySelector('.grpS'), y0 = sh0 ? sh0.scrollTop : 0, l0 = sh0 && sh0.querySelector('.grpV') ? sh0.querySelector('.grpV').scrollTop : 0;
  m.hidden = false;
  requestAnimationFrame(() => { const sh = m.querySelector('.grpS'); if (sh && sh0) { sh.scrollTop = y0; const v = sh.querySelector('.grpV'); if (v) v.scrollTop = l0; } }); // bez skoku na górę
  m.innerHTML = `<div class="sheet bzDet grpS"><div class="row"><b class="grow" style="font-size:19px">👥 Grupa pojazdów</b><button class="btn s" data-a="close">Zamknij</button></div>
    <label class="f">Nazwa</label><input data-in="grpN" data-id="${gr.id}" maxlength="40" value="${esc(gr.n)}">
    <label class="f">Pojazdy w grupie (<span id="grpCnt">${gr.vs.length}</span>)</label>
    <div class="chips">${[null, ...homes].map(hm => `<button class="${hm === fh ? 'on' : ''}" data-a="grpF" data-v="${hm || ''}">${hm ? `🅿️ ${esc(LOC[hm] ? LOC[hm].n : '?')} <small>${S.veh.filter(u => u.home === hm).length}</small>` : 'Wszystkie'}</button>`).join('')}</div>
    ${fh ? `<div class="btns" style="margin:4px 0 8px"><button class="btn s" data-a="grpAll" data-id="${gr.id}" data-v="${fh}">Zaznacz wszystkie z ${esc(LOC[fh].n)}</button><button class="btn s" data-a="grpNone" data-id="${gr.id}" data-v="${fh}">Odznacz</button></div>` : ''}
    <div class="grpV">${list.map(u => { const on = gr.vs.includes(u.id), og = !on && grpOf(u);
      return `<button class="${on ? 'on' : ''}${og ? ' lock' : ''}" data-a="grpTog" data-id="${gr.id}" data-v="${u.id}" ${og ? 'disabled' : ''}><span class="ck">${on ? '✓' : og ? '🔒' : ''}</span><span class="grow"><b>${uIc(u, false)} ${uName(u, false)}</b><small>${qty(uCap(u, false))} t · garaż ${esc(LOC[u.home] ? LOC[u.home].n : '?')}${og ? ` · w grupie „${esc(og.n)}” — najpierw wyjmij go tam` : u.r ? ' · ma własną trasę (zostanie zastąpiona)' : ''}</small></span></button>`; }).join('') || '<div class="mut small">Brak pojazdów.</div>'}</div>
    <div class="mut small" style="margin-top:6px">Pojazd może być tylko w jednej grupie.</div>
    <label class="f" style="margin-top:14px">Harmonogram</label>
    <div class="mut small" style="margin:-2px 0 8px">Każde okno ma swoją trasę. Poza oknami pojazdy wracają do garażu. Zmiana trasy następuje po skończeniu bieżącego kursu.</div>
    ${gr.sch.map((x, i) => `<div class="grpW ${curA.includes(i) ? 'now' : ''}"><div class="row"><span class="grow"><b>${curA.includes(i) ? '▶ ' : ''}Okno ${i + 1}</b></span>
        <select data-in="grH0" data-id="${gr.id}" data-i="${i}">${Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${h === x.h0 ? 'selected' : ''}>${hhmm(h)}</option>`).join('')}</select><span class="mut">–</span>
        <select data-in="grH1" data-id="${gr.id}" data-i="${i}">${Array.from({ length: 24 }, (_, h) => h + 1).map(h => `<option value="${h % 24 === x.h0 ? x.h0 : h}" ${(h === x.h1 || (h === 24 && x.h1 === 0 && x.h0 !== 0)) ? 'selected' : ''}>${h === 24 ? '24:00' : hhmm(h)}</option>`).join('')}<option value="${x.h0}" ${x.h0 === x.h1 ? 'selected' : ''}>całą dobę</option></select></div>
      ${(() => { const c = x.r && !x.r.auto && (S.ct || []).find(c => c.st === 'on' && c.g === x.r.g && sameFirm(x.r.dr, c)); if (!c) return ''; const cw = G[c.g].w, cd = c.per - ctLeft(c);
        return `<div class="ctNorm ${ctLeft(c) <= 1e-6 ? 'ok' : ''}"><span>📄 Kontrakt ${esc(c.fn)}: <b>${qty(cd * cw)}/${qty(c.per * cw)} t</b> dziś${ctLeft(c) <= 1e-6 ? ' · ✓ norma wykonana' : ''}</span><i style="width:${Math.min(100, cd / c.per * 100)}%"></i></div>
          <div class="seg3" style="margin-top:6px">${CT_AFTER.map(([k2, n]) => `<button class="${(x.r.after || 'best') === k2 ? 'on' : ''}" data-a="grpAfter" data-id="${gr.id}" data-i="${i}" data-v="${k2}">${n}</button>`).join('')}</div><div class="mut small" style="margin-top:4px">Po wykonaniu normy: ${CT_AFTER.find(y => y[0] === (x.r.after || 'best'))[2]}.</div>`; })()}
      ${slotRq(x).length ? slotRq(x).map((t, j, A) => `<div class="grpR">${A.length > 1 ? `<span class="rqN">${j + 1}</span>` : ''}<span class="grow">${rIc(t)} ${esc(rTxt(t))}<small>${G[t.g] && !gr.vs.some(id => { const v = S.veh.find(y => y.id === id); return v && !noCarry(v, false, t.g); }) ? `<b class="neg">🚫 nikt w grupie tego nie wozi${LAW[t.g] ? ' — dodaj lawetę' : ''}</b> · ` : ''}${iqTxt(t) ? `${iqTxt(t)} · ` : ''}${t.wantT ? `${qty(t.wantT)} t na kurs` : 'pełna ładowność'}${t.full ? ' · pełny ładunek' : ''}</small></span>
        <button class="btn s" data-a="grpRqDel" data-id="${gr.id}" data-i="${i}" data-v="${j}" aria-label="Usuń zlecenie">🗑</button></div>`).join('') + (slotRq(x).length > 1 ? '<div class="mut small rqH">Pojazdy robią zlecenia po kolei, w kółko — pomijają te, gdzie jest zapas albo brak towaru.</div>' : '')
        : '<div class="grpR"><span class="grow mut">Brak trasy — w tym oknie pojazdy stoją w garażu</span></div>'}
        ${gr.sch.length > 1 ? `<div class="grpR"><span class="grow"></span><button class="btn s" data-a="grpWDel" data-id="${gr.id}" data-i="${i}">Usuń okno</button></div>` : ''}
        <div class="grpK"><span class="mut small">${x.r ? '+ Zlecenie:' : 'Ustaw trasę:'}</span>${[['send', '📤 Wywóz', 'z Twojego składu do odbiorcy'], ['in', '📥 Przywóz', 'do Twojego zakładu'], ['buy', '🛒 Zakupy', 'kup i przywieź']].map(([v, n, t]) => `<button class="btn s ${!x.r && v === 'send' ? 'p' : v === 'buy' ? 'b' : ''}" data-a="grpRt" data-id="${gr.id}" data-i="${i}" data-v="${v}" data-q="${x.r ? 1 : ''}" title="${t}">${n}</button>`).join('')}</div></div>`).join('')}
    ${gr.sch.length < 6 ? `<button class="btn s" data-a="grpWAdd" data-id="${gr.id}">+ Dodaj okno czasowe</button>` : ''}
    ${grpOverlap(gr) ? '<div class="flow">Okna nachodzą na siebie — w części wspólnej pojazdy biorą zlecenia ze wszystkich tych okien i wożą to, czego teraz najbardziej brakuje.</div>' : ''}
    <div class="btns" style="margin-top:16px"><button class="btn" data-a="grpDel" data-id="${gr.id}">${ui.grpDelArm === gr.id ? 'Na pewno usunąć grupę?' : 'Usuń grupę'}</button></div>
  </div>`;
}
const grpOverlap = gr => { for (let h = 0; h < 24; h++) if (gr.sch.filter(x => inWin(x, h + .5)).length > 1) return true; return false; };
// ===== KIEROWCY: zatrudnienie (maks. 2 na pojazd), zmiany, płace (≥ minimalna krajowa), doświadczenie, morale =====
// minimalna stawka godzinowa 2026 (wg Eurostat/ustaw; miesięczna ÷ 168 h); [kwota, waluta, 1 = brak ustawowej — wg układów zbiorowych]
const MINW = { PL: [31.40, 'PLN'], DE: [13.90, 'EUR'], FR: [12.02, 'EUR'], GB: [12.71, 'GBP'], US: [7.25, 'USD'], CA: [17.75, 'CAD'], AU: [24.95, 'AUD'], JP: [1121, 'JPY'],
  LU: [16.10, 'EUR'], IE: [14.15, 'EUR'], NL: [13.66, 'EUR'], BE: [12.57, 'EUR'], ES: [8.22, 'EUR'], SI: [7.61, 'EUR'], LT: [6.86, 'EUR'], CY: [6.48, 'EUR'], PT: [6.39, 'EUR'],
  HR: [6.25, 'EUR'], GR: [6.11, 'EUR'], MT: [5.92, 'EUR'], CZ: [5.50, 'EUR'], SK: [5.45, 'EUR'], EE: [5.27, 'EUR'], HU: [4.99, 'EUR'], RO: [4.73, 'EUR'], LV: [4.64, 'EUR'],
  BG: [3.69, 'EUR'], UA: [1.03, 'EUR'], MD: [1.90, 'EUR'], RS: [3.30, 'EUR'], BA: [3.00, 'EUR'], ME: [3.90, 'EUR'], MK: [3.20, 'EUR'], AL: [2.60, 'EUR'], TR: [3.20, 'EUR'],
  AT: [12.0, 'EUR', 1], DK: [16.8, 'EUR', 1], FI: [11.0, 'EUR', 1], IT: [9.0, 'EUR', 1], SE: [12.5, 'EUR', 1], NO: [19.0, 'EUR', 1], CH: [24.0, 'EUR', 1], IS: [16.0, 'EUR', 1] };
const minW = cc => { const m = MINW[cc]; return m && FX0[m[1]] ? m[0] / rate(m[1]) : [10, 2.5, 1][tierOf(cc)]; }; // $/h
const DRV_MAX = 3, YR_H = 200; // do 3 kierowców: 6–14, 14–22, nocka 22–6
const SH_STD = [[6, 14], [14, 22], [22, 6]];
const SH_N = ['ranna', 'popołudniowa', 'nocna']; // 200 h jazdy = rok doświadczenia (w grze)
const FN = { PL: ['Jan', 'Piotr', 'Krzysztof', 'Andrzej', 'Tomasz', 'Paweł', 'Michał', 'Marcin', 'Kamil', 'Łukasz', 'Grzegorz', 'Anna', 'Katarzyna', 'Magdalena'],
  DE: ['Thomas', 'Michael', 'Andreas', 'Stefan', 'Christian', 'Markus', 'Jan', 'Lukas', 'Sabine', 'Julia'], _: ['Alex', 'Marco', 'Luca', 'Ivan', 'Mark', 'Pavel', 'Jonas', 'Elena', 'Sofia', 'Nina'] };
const drvYrs = d => Math.min(25, (d.x || 0) / YR_H);
const drvLvl = d => { const y = drvYrs(d); return y < 2 ? 'nowicjusz' : y < 6 ? 'kierowca' : y < 12 ? 'doświadczony' : 'weteran'; };
const drvExp = d => minW(d.cc) * (1 + .04 * drvYrs(d)); // oczekiwana płaca: rośnie z doświadczeniem (do 2× minimalnej)
const shLen = sh => sh[0] === sh[1] ? 24 : sh[1] > sh[0] ? sh[1] - sh[0] : 24 - sh[0] + sh[1];
const onSh = (d, h) => !(d.off && S && S.clock < d.off) && inWin({ h0: d.sh[0], h1: d.sh[1] }, h); // na urlopie nie jeździ
const drvsOf = (s, u) => (s.drv || []).filter(d => d.vid === u.id);
const drvOn = (s, u) => { if (ui.noDrv) return { n: 'test', x: 0, m: 70, w: 0, sh: [0, 0] }; const h = clockH(s); return drvsOf(s, u).find(d => onSh(d, h)) || null; }; // ui.noDrv — tylko testy (dev)
function drvWhy(d) { // co wpływa na morale
  const r = [], q = d.w / drvExp(d), len = shLen(d.sh);
  if (q < .97) r.push(`płaca ${Math.round((1 - q) * 100)}% poniżej oczekiwań`); else if (q > 1.08) r.push(`dobra płaca (+${Math.round((q - 1) * 100)}%)`);
  if (len > 8) r.push(`za długa zmiana: ${len} h`);
  if (d.mbU && S && S.clock < d.mbU && d.mb) r.push('docenia Twoją decyzję');
  if (d.off && S && S.clock < d.off) r.push('na urlopie');
  return r;
}
const drvTarget = d => clamp(70 + clamp((d.w / drvExp(d) - 1) * 80, -50, 25) + (shLen(d.sh) > 8 ? -5 * (shLen(d.sh) - 8) : shLen(d.sh) <= 6 ? 3 : 0) + (d.mbU && S && S.clock < d.mbU ? d.mb || 0 : 0) + wcT(d.wc, d.w, drvExp(d)), 0, 100); // 70 = zadowolony; płaca −20% → −16, każda godzina ponad 8 → −5
function drvF(s, u) { // wpływ kierowcy na czas i paliwo: doświadczenie pomaga, niskie morale szkodzi
  const d = drvOn(s, u) || drvsOf(s, u)[0]; if (!d) return { t: 1, f: 1 }; return drvFd(d);
}
function drvFd(d) {
  const y = drvYrs(d), low = d.m < 50 ? (50 - d.m) / 250 : 0;
  return { t: (1 - .004 * y) * (1 + low), f: (1 - .006 * y) * (1 + low) };
}
const mIc = m => m >= 70 ? '😊' : m >= 50 ? '🙂' : m >= 30 ? '😐' : '😠';
function drvWait(s, u) {
  const ds = drvsOf(s, u); if (!ds.length) return 'brak kierowcy — przypisz go (Transport › Kierowcy)';
  const h = clockH(s); let best = 24;
  for (const d of ds) { const a = (d.sh[0] - h + 24) % 24; if (a < best) best = a; }
  return `czeka na zmianę kierowcy (za ${durTxt(best * HOUR)})`;
}
const NIGHT_K = .25, OT_K = .25; // dodatek nocny (22:00–6:00) i za nadgodziny
const isNight = h => h >= 22 || h < 6;
const shHrs = sh => Array.from({ length: 24 }, (_, h) => h).filter(h => inWin({ h0: sh[0], h1: sh[1] }, h + .5));
const nightH = sh => shHrs(sh).filter(isNight).length;
const dayCost = (w, sh) => shHrs(sh).reduce((a, h) => a + w * (1 + (isNight(h) ? NIGHT_K : 0)), 0); // płaca za dobę z dodatkiem nocnym
function garPos(s, u) { const L = s.L[u.home], p = L && plots(L).find(x => x.g); return p ? [p.la, p.lo] : [LOC[u.home].la, LOC[u.home].lo]; }
const atBase = (s, u) => u.at === u.home && (!u.pos || near(u.pos, garPos(s, u))); // bez pozycji = stoi w garażu (nowy pojazd)
function drvLast(s, u) { const h = clockH(s); return drvsOf(s, u).sort((a, b) => ((h - a.sh[1] + 24) % 24) - ((h - b.sh[1] + 24) % 24))[0] || null; } // komu ostatnio skończyła się zmiana
const otNow = (s, u) => !ui.noDrv && !!drvsOf(s, u).length && !drvOn(s, u) && u.st !== 'idle'; // po zmianie: kończy kurs i wraca do bazy
function drvHome(s, u) { // koniec zmiany poza bazą — kierowca wraca do garażu (nadgodziny)
  if (ui.noDrv || u.st !== 'idle' || u.pend || !drvsOf(s, u).length || drvOn(s, u) || atBase(s, u)) return false;
  goHome(s, u); if (u.st !== 'idle') { u.wait = ''; return true; } return false;
}
function drvHourly(s) { // co godzinę: płace (+25% nocą), nadgodziny (+25%), doświadczenie, morale
  const h = clockH(s), night = isNight(Math.floor(h)); let pay = {};
  for (const d of s.drv || []) if (d.vid != null && !s.veh.some(v => v.id === d.vid)) { d.vid = null; addNews(s, `👤 ${d.n} przechodzi do rezerwy — jego pojazdu nie ma już w firmie`); }
  for (const d of s.drv || []) {
    const u = s.veh.find(v => v.id === d.vid);
    if (inWin({ h0: d.sh[0], h1: d.sh[1] }, h)) { const c = curOfCC(d.cc), v = d.w * (1 + (night ? NIGHT_K : 0)); pay[c] = (pay[c] || 0) + v; if (u && (u.st !== 'idle' || u.r)) { const gg = u.q > 0 ? u.g : (u.r && u.r.g) || u.wg; if (gg) pxAdd(s, gg, 't', v, 0); } d.paidT = (d.paidT || 0) + v; if (night) d.nD = (d.nD || 0) + v - d.w; if (!onLeave(d)) { d.hW = (d.hW || 0) + 1; if (u && u.st !== 'idle') d.x = (d.x || 0) + 1; } } // urlop płatny
    d.m = clamp((d.m ?? 70) + (drvTarget(d) - (d.m ?? 70)) * .04, 0, 100);
  }
  for (const u of s.veh) { // nadgodziny: zmiana się skończyła, a pojazd jeszcze jedzie (kończy kurs, wraca do bazy)
    if (!drvsOf(s, u).length || drvOn(s, u) || ui.noDrv) continue;
    if (u.st === 'idle') { drvHome(s, u); if (u.st === 'idle') continue; }
    const d = drvLast(s, u); if (!d) continue;
    const c = curOfCC(d.cc), v = d.w * (1 + OT_K + (night ? NIGHT_K : 0));
    pay[c] = (pay[c] || 0) + v; d.paidT = (d.paidT || 0) + v; d.hW = (d.hW || 0) + 1; d.x = (d.x || 0) + 1; d.otD = (d.otD || 0) + 1; d.otC = (d.otC || 0) + v;
  }
  for (const c in pay) { payC(s, c, pay[c]); fin(s, 'plac', -pay[c]); } // pay w $ (payC przelicza na walutę)
  rotTick(s); msgGen(s);
}
function drvDaily(s) { // co dobę: podsumowanie nadgodzin; kto ma dość — odchodzi
  const ot = (s.drv || []).filter(d => d.otD), oh = ot.reduce((a, d) => a + d.otD, 0);
  if (oh) addNews(s, `🕐 Nadgodziny przez dobę: ${oh} h (${ot.map(d => `${shortN(d.n)} ${d.otD} h`).join(', ')}) — koszt ${mH(ot.reduce((a, d) => a + d.otC, 0))} z dodatkiem +25%`);
  for (const d of s.drv || []) { d.otY = d.otD || 0; d.otD = 0; d.otC = 0; d.nD = 0; }
  for (const d of [...(s.drv || [])]) { if (d.m >= 30) continue;
    if (Math.random() < (30 - d.m) / 60) { drvRelease(s, d, 'quit'); s.drv = s.drv.filter(x => x !== d); const u = s.veh.find(v => v.id === d.vid);
      addNews(s, `😠 Kierowca ${d.n} odszedł z pracy (morale ${Math.round(d.m)}%)${u ? ` — ${uName(u, false)} ${drvsOf(s, u).length ? 'ma jeszcze drugiego kierowcę' : 'stoi bez kierowcy'}` : ''}`); } }
}
const KAT = { B: 0, C: 1, CE: 2 }, VKAT = { van: 'B', truck: 'C', tir: 'CE', law4: 'C', law8: 'CE', law12: 'CE' }, KATN = k => k === 'CE' ? 'C+E' : k;
const katOf = d => d.kat || 'CE'; // kierowcy sprzed v0.58 — wszystkie kategorie
const katOk = (d, u) => !u || KAT[katOf(d)] >= KAT[VKAT[u.k] || 'B'];
const katTxt = d => ['B', 'C', 'C+E'].slice(0, KAT[katOf(d)] + 1).join(', ');
const katB = d => `<span class="kat k${KAT[katOf(d)]}">${KATN(katOf(d))}</span>`;
const hName = (f, s) => /a$/.test(f) && /(ski|cki|dzki)$/.test(s) ? `${f} ${s.slice(0, -1)}a` : `${f} ${s}`; // Anna Kowalska
const shortN = n => { const p = String(n).split(' '); return p.length > 1 ? `${p[0]} ${p[1].slice(0, 1)}.` : n; };
const shTxt = sh => `${hhmm(sh[0])}–${sh[1] ? hhmm(sh[1]) : '24:00'}`;
const yrTxt = d => `${drvYrs(d).toFixed(1).replace('.', ',')} roku`;
const drvFree = s => (s.drv || []).filter(d => d.vid == null);
const drvLid = d => { const u = S.veh.find(v => v.id === d.vid); return u && LOC[u.home] ? u.home : d.lid && LOC[d.lid] ? d.lid : S.hl; };
const askIn = (c, cc) => cc === c.cc ? c.ask : Math.max(minW(cc), drvExp({ ...c, cc }) * (c.ask / Math.max(1e-9, drvExp(c)))); // oczekiwania w innym kraju
const PREVF = { PL: ['Trans', 'Logistyka', 'Spedycja', 'Transport'], DE: ['Spedition', 'Logistik', 'Transporte'], AT: ['Spedition', 'Logistik'], CH: ['Logistik', 'Transporte'], _: ['Logistics', 'Cargo', 'Transport'] };
function drvPool(s) { // kandydaci AI w krajach, w których działasz — 18 na kraj, nowi co 12 h gry
  const sl = Math.floor(gNow() / (12 * HOUR)), own = Object.keys(s.L).length ? Object.keys(s.L) : [s.hl], key = sl + '|' + own.join(',');
  if (ui.poolK !== key) {
    const byCC = {}, out = [];
    const ccOf = t => { const L = LOC[t]; if (!L) return ''; if (L.cc) return L.cc; let nd = 1e9, cc = ''; for (const o of BYC[L.c] || []) if (o.cc) { const d2 = kmLL(L.la, L.lo, o.la, o.lo); if (d2 < nd) { nd = d2; cc = o.cc; } } return cc; };
    for (const id of own) { let ts = [id]; try { ts = [id, ...vehDests(id).slice(0, 30)]; } catch (e) {} for (const t of ts) { const cc = ccOf(t) || (LOC[s.hl] && LOC[s.hl].cc) || 'PL'; if (LOC[t]) (byCC[cc] = byCC[cc] || new Set()).add(t); } }
    for (const cc in byCC) {
      const towns = [...byCC[cc]].sort(), sn = SURN[cc] || SURN._, fn = FN[cc] || FN._, pv = PREVF[cc] || PREVF._;
      for (let i = 0; i < 18; i++) {
        const id = `c${cc}${sl}-${i}`, r = n => hashS(id + n) % 10000 / 10000;
        const x = Math.round(Math.pow(r(1), 1.6) * 22 * YR_H), y = x / YR_H, kr = r(5) * .7 + Math.min(1, y / 12) * .5;
        const d = { id, src: 'ai', n: hName(fn[Math.floor(r(2) * fn.length)], sn[Math.floor(r(3) * sn.length)]), cc, x, m: 70, lid: towns[Math.floor(r(6) * towns.length)],
          age: Math.round(20 + y + r(7) * 14), kat: kr > .75 ? 'CE' : kr > .4 ? 'C' : 'B', prev: y < .5 ? '' : `${sn[Math.floor(r(8) * sn.length)]} ${pv[Math.floor(r(9) * pv.length)]}`, t: sl * 12 * HOUR };
        d.ask = Math.max(minW(cc), drvExp(d) * (.95 + r(4) * .2)); out.push(d);
      }
    }
    ui.poolK = out.length ? key : null; ui.poolV = out;
  }
  return ui.poolV.filter(c => !(s.hired || {})[c.id]);
}
const drvCands = (s, cc) => drvPool(s).filter(c => c.cc === cc).slice(0, 6);
// ----- rotacja zmian co tydzień: nocka → popołudnie → rano → nocka… (zmiana startuje 8 h wcześniej), w poniedziałek gry o 6:00 -----
const rotStep = sh => { const len = shLen(sh); return 24 % len === 0 && len < 24 ? len : 8; };
const rotNext = sh => { const st = rotStep(sh); return [(sh[0] - st + 24) % 24, (sh[1] - st + 24) % 24]; };
function rotIn(s) { // za ile godzin następna rotacja
  const wk = Math.floor((s.hour || 0) / 168), ch = clockH(s), w0 = s.rotWk ?? wk;
  if (wk > w0) return ((6 - ch) + 24) % 24 || 24;
  const hb = 168 - ((s.hour || 0) % 168); return hb + (((6 - (ch + hb) % 24) + 24) % 24);
}
const rotDay = s => Math.floor(((s.hour || 0) + rotIn(s)) / 24) + 1;
function rotTick(s) { // co godzinę: nowy tydzień gry + godzina 6:00 → kierowcy z rotacją dostają kolejną zmianę
  const wk = Math.floor((s.hour || 0) / 168); if (s.rotWk == null) s.rotWk = wk;
  if (wk <= s.rotWk || Math.floor(clockH(s)) % 24 !== 6) return;
  s.rotWk = wk; const ds = (s.drv || []).filter(d => d.rot); if (!ds.length) return;
  for (const d of ds) d.sh = rotNext(d.sh);
  for (const u of s.veh) if (u.st === 'idle' && u.r && drvsOf(s, u).some(d => d.rot)) routeNext(s, u, false);
  addNews(s, `🔄 Nowy tydzień — rotacja zmian: ${ds.length} ${pl(ds.length, 'kierowca ma', 'kierowców ma', 'kierowców ma')} nowe zmiany (${ds.slice(0, 4).map(d => `${shortN(d.n)} ${shTxt(d.sh)}`).join(', ')}${ds.length > 4 ? '…' : ''})`);
}
const rotTxt = d => d.rot ? `od dnia ${rotDay(S)}, 6:00: ${shTxt(rotNext(d.sh))}` : '';
function nextSh(s, u) { // pierwsza standardowa zmiana, której nikt w tym aucie nie pokrywa
  const ds = drvsOf(s, u); return [...(SH_STD.find(x => !ds.some(d => onSh(d, x[0] + .5))) || SH_STD[Math.min(ds.length, 2)])];
}
function drvHire(s, u, c, o = {}) { // u — pojazd albo null (rezerwa); o: { w, sh }
  const cc = u && LOC[u.home] ? LOC[u.home].cc : c.cc, ask = askIn(c, cc), w = Math.max(minW(cc), o.w ?? ask);
  const d = { id: s.nid++, n: c.n, cc, x: c.x || 0, kat: c.kat || 'CE', age: c.age || 30, lid: c.lid, w, m: w >= ask * .99 ? 72 : 62, vid: u ? u.id : null, t0: s.clock,
    sh: o.sh ? [...o.sh] : u ? nextSh(s, u) : [6, 14], rot: true }; // rotacja zmian domyślnie włączona
  (s.drv = s.drv || []).push(d);
  if (/^c/.test(c.id)) { const sl = Math.floor(gNow() / (12 * HOUR)); (s.hired = s.hired || {})[c.id] = sl; for (const k in s.hired) if (s.hired[k] < sl - 2) delete s.hired[k]; }
  return d;
}
function hiredNews(d, u) {
  addNews(S, `👤 Zatrudniono: ${d.n} (kat. ${katTxt(d)}) — ${u ? uName(u, false) : 'rezerwa'}, ${mL(d.w, drvLid(d))}/h, zmiana ${shTxt(d.sh)}`);
  toast(`Zatrudniono: ${d.n}${u ? ` → ${uName(u, false)}` : ' (rezerwa)'}`);
}
function drvAssign(s, d, u) { // przypisanie do pojazdu (u = null → rezerwa); zwraca błąd albo ''
  if (u) {
    if (!katOk(d, u)) return `${d.n} nie ma prawa jazdy kat. ${KATN(VKAT[u.k])}`;
    if (d.vid !== u.id && drvsOf(s, u).length >= DRV_MAX) return `${uName(u, false)} ma już ${DRV_MAX} kierowców`;
  }
  d.vid = u ? u.id : null;
  if (u && LOC[u.home] && LOC[u.home].cc !== d.cc) { const q = d.w / Math.max(1e-9, drvExp(d)); d.cc = LOC[u.home].cc; d.w = Math.max(minW(d.cc), drvExp(d) * q); } // praca w innym kraju — płaca wg tamtejszych stawek
  if (u && u.st === 'idle' && u.r) routeNext(s, u, false);
  return '';
}
function drvAutoAssign(s) { // rezerwa → pojazdy bez kierowcy (najpierw najbliżej)
  let n = 0;
  for (const u of [...s.veh].sort((a, b) => KAT[VKAT[b.k] || 'B'] - KAT[VKAT[a.k] || 'B'])) { if (drvsOf(s, u).length) continue; // najpierw TIR-y, żeby kat. C+E nie poszła do dostawczaków
    const d = drvFree(s).filter(d => katOk(d, u)).sort((a, b) => (KAT[katOf(a)] - KAT[katOf(b)]) || km(drvLid(a), u.home) - km(drvLid(b), u.home))[0];
    if (d && !drvAssign(s, d, u)) n++; }
  return n;
}
function drvRelease(s, d, why) { // zwolniony / odszedł → rynek pracy (praca.xyx) dla innych graczy
  if (!DB || !USER) return;
  DB.collection('kierowcy').add({ uid: USER.uid, firm: clean(s.name), n: d.n, cc: d.cc, x: Math.round(d.x || 0), kat: katOf(d), age: d.age || 30, lid: drvLid(d),
    ask: Math.round(drvExp(d) * (why === 'quit' ? 1.12 : 1.03) * 1e4) / 1e4, why, ts: Date.now(), tg: s.clock }).catch(() => {});
}
// ----- kierowcy innych graczy (Firestore kierowcy/{id}): kto zwolniony albo odszedł, ten szuka pracy -----
let PR = [];
const PR_TTL = 7 * 864e5;
function listenPr() { if (!DB || ui.prUnsub) return; ui.prUnsub = 1; ui.prUnsub = DB.collection('kierowcy').onSnapshot(sn => { const now = Date.now(); PR = sn.docs.map(d => ({ id: d.id, ...d.data() }));
  if (USER) for (const x of PR) if (x.uid === USER.uid && now - (x.ts || 0) > PR_TTL) DB.collection('kierowcy').doc(x.id).delete().catch(() => {});
  PR = PR.filter(x => now - (x.ts || 0) <= PR_TTL && x.n && LOC[x.lid] && x.cc); bzRefresh(); }, () => {}); }
const prCand = x => ({ id: 'p:' + x.id, doc: x.id, src: 'pl', n: x.n, cc: x.cc, x: x.x || 0, m: 70, kat: x.kat || 'B', age: x.age || 30, lid: x.lid, ask: Math.max(minW(x.cc), x.ask || 0), prev: x.firm || '?', why: x.why, t: x.tg || 0 });
function prHire(c, u, o) {
  if (!DB || !USER) return; const ref = DB.collection('kierowcy').doc(c.doc);
  DB.runTransaction(tx => tx.get(ref).then(d => { if (!d.exists) return null; tx.delete(ref); return d.data(); }))
    .then(v => { if (!v) { toast('Ktoś już zatrudnił tę osobę'); $('modal').hidden = true; return; } const nd = drvHire(S, u, prCand({ id: c.doc, ...v }), o); hiredNews(nd, u); $('modal').hidden = true; save(); render(true); })
    .catch(() => toast('Nie udało się zatrudnić (sprawdź reguły Firestore)'));
}
// ----- ogłoszenia o pracę (S.jobs): kandydaci zgłaszają się sami, tym chętniej, im lepsza płaca -----
const JOB_FEE = 25; // $ za dobę ogłoszenia
const jobTitle = a => `Kierowca kat. ${KATN(a.kat)} — ${LOC[a.lid] ? LOC[a.lid].n : '?'}`;
function jobP(a) { // szansa na zgłoszenie w godzinie
  const q = a.w / minW(a.cc), len = shLen(a.sh), maxY = Math.max(0, (q * 1.08 - 1) / .04);
  let p = clamp(.12 + (q - 1) * .9, .04, .85) * (len > 8 ? Math.max(.25, 1 - (len - 8) * .15) : 1) * [1, .8, .6][KAT[a.kat]];
  if ((a.minY || 0) > maxY) p *= .15;
  return { p, maxY };
}
function jobsHourly(s) {
  for (const a of s.jobs || []) { if (a.st !== 'on') continue;
    if ((a.until != null && s.clock >= a.until) || a.got >= a.n) { a.st = 'end'; a.until = Math.min(a.until ?? s.clock, s.clock); addNews(s, `📋 Ogłoszenie „${jobTitle(a)}” zakończone — zatrudniono ${a.got}/${a.n}`); continue; }
    if (a.until == null && s.clock >= a.paid) { const c = curOfCC(a.cc); // na stałe: opłata co dobę
      if (!canC(s, c, JOB_FEE)) { a.st = 'end'; a.until = s.clock; addNews(s, `📋 Ogłoszenie „${jobTitle(a)}” zdjęte — brak ${c} na opłatę`); continue; }
      payC(s, c, JOB_FEE); fin(s, 'plac', -JOB_FEE); a.paid += DAY; }
    if ((a.apps = a.apps || []).length >= 10) continue;
    const { p, maxY } = jobP(a); if (Math.random() >= p) continue;
    const R = arr => arr[Math.floor(Math.random() * arr.length)], sn = SURN[a.cc] || SURN._, fn = FN[a.cc] || FN._, y = Math.min(25, (a.minY || 0) + Math.random() * Math.max(.5, maxY - (a.minY || 0)));
    const c = { id: 'a' + s.nid++, src: 'app', job: a.id, n: hName(R(fn), R(sn)), cc: a.cc, x: Math.round(y * YR_H), m: 70, lid: a.lid, age: Math.round(20 + y + Math.random() * 14),
      kat: a.kat !== 'CE' && Math.random() < y / 15 ? (a.kat === 'B' ? 'C' : 'CE') : a.kat, prev: y < .5 ? '' : `${R(sn)} ${R(PREVF[a.cc] || PREVF._)}`, t: s.clock };
    c.ask = Math.max(minW(a.cc), drvExp(c) * (.95 + Math.random() * .1));
    a.apps.push(c); addNews(s, `📨 Zgłoszenie do pracy: ${c.n} (${drvLvl(c)}, kat. ${katTxt(c)}) — „${jobTitle(a)}”`);
  }
  s.jobs = (s.jobs || []).filter(a => a.st === 'on' || s.clock - (a.until ?? s.clock) < 3 * DAY);
}
function jobAcc(aid, cid) {
  const a = (S.jobs || []).find(x => x.id == aid), c = a && (a.apps || []).find(x => x.id === cid); if (!c) return;
  const u = a.auto ? S.veh.filter(v => !drvsOf(S, v).length && katOk(c, v)).sort((p, q) => KAT[VKAT[q.k] || 'B'] - KAT[VKAT[p.k] || 'B'] || km(p.home, a.lid) - km(q.home, a.lid))[0] || null : null;
  const nd = drvHire(S, u, c, { w: a.w, sh: a.sh }); a.apps = a.apps.filter(x => x !== c); a.got = (a.got || 0) + 1; hiredNews(nd, u);
  if (a.got >= a.n) { a.st = 'end'; a.apps = []; a.until = Math.min(a.until ?? S.clock, S.clock); addNews(S, `📋 Ogłoszenie „${jobTitle(a)}” zamknięte — komplet: ${a.got}/${a.n}`); }
}
// ----- wspólne kawałki UI kierowców -----
function drvCardHtml(d) { // płaca, zmiana, morale, zwolnienie
  const lid = drvLid(d), cur = curOfCC(d.cc), mw = minW(d.cc), ex = drvExp(d), len = shLen(d.sh), why = drvWhy(d), t = drvTarget(d);
  return `<div class="drvC"><div class="row"><span class="av">${esc(d.n.slice(0, 1))}</span><span class="grow"><b>${esc(d.n)}</b><small>${drvLvl(d)} · ${yrTxt(d)} doświadczenia · ${katB(d)}</small></span><span class="mor ${d.m < 30 ? 'bad' : d.m < 50 ? 'mid' : ''}">${mIc(d.m)} ${Math.round(d.m)}%</span></div>
    <div class="mbar"><i style="width:${d.m}%"></i><b style="left:${t}%" title="dąży do"></b></div>
    <div class="mut small">${why.length ? why.join(' · ') : 'zadowolony'}${Math.abs(t - d.m) > 3 ? ` — morale ${t > d.m ? 'rośnie' : 'spada'} do ${Math.round(t)}%` : ''}${d.m < 30 ? ' · <span class="neg">może odejść!</span>' : ''}</div>
    <label class="f">Płaca (${cur}/h)</label>
    <div class="row" style="gap:8px"><input type="number" inputmode="decimal" step="0.1" min="${(mw * rate(cur)).toFixed(2)}" value="${(d.w * rate(cur)).toFixed(2)}" data-in="drvW" data-id="${d.id}" style="flex:1"><span class="mut small">oczekuje ${mL(ex, lid)}</span></div>
    <div class="chips">${[['minimalna', mw], ['oczekiwana', ex], ['+10%', ex * 1.1]].map(([n, v]) => `<button data-a="drvWset" data-id="${d.id}" data-v="${v}">${n} · ${mL(v, lid)}</button>`).join('')}</div>
    <label class="f">Zmiana</label>
    <div class="row" style="gap:6px"><select data-in="drvH0" data-id="${d.id}">${Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${h === d.sh[0] ? 'selected' : ''}>${hhmm(h)}</option>`).join('')}</select><span class="mut">–</span>
      <select data-in="drvH1" data-id="${d.id}">${Array.from({ length: 24 }, (_, h) => h + 1).map(h => `<option value="${h % 24}" ${h % 24 === d.sh[1] ? 'selected' : ''}>${h === 24 ? '24:00' : hhmm(h)}</option>`).join('')}</select>
      <span class="grow mut small" style="text-align:right">${len} h${len > 8 ? ' <span class="neg">· ponad 8 h — morale spada</span>' : ''}</span></div>
    <button class="rotB ${d.rot ? 'on' : ''}" data-a="drvRot" data-id="${d.id}"><span class="sw"><i></i></span><span class="grow"><b>🔄 Rotacja zmian co tydzień</b><small>${d.rot ? rotTxt(d) : 'nocka → popołudnie → rano → nocka… (zmiana o 8 h wcześniej)'}</small></span></button>
    <div class="row" style="margin-top:8px;gap:6px"><span class="grow mut small">Koszt: ${mL(dayCost(d.w, d.sh), lid)} na dobę${nightH(d.sh) ? ` · ${nightH(d.sh)} h nocnych +25%` : ''}${d.otD || d.otY ? ` · nadgodziny: ${d.otD ? `dziś ${d.otD} h` : `wczoraj ${d.otY} h`}` : ''}</span>${d.vid != null ? `<button class="btn s" data-a="drvSet" data-id="${d.id}" data-v="">Do rezerwy</button>` : ''}<button class="btn s" data-a="drvFire" data-id="${d.id}">${ui.drvFire === d.id ? 'Na pewno zwolnić?' : 'Zwolnij'}</button></div></div>`;
}
function keepScroll(m, cls) { const sh0 = !m.hidden && m.querySelector('.' + cls), y0 = sh0 ? sh0.scrollTop : 0; m.hidden = false; requestAnimationFrame(() => { const sh = m.querySelector('.' + cls); if (sh && sh0) sh.scrollTop = y0; }); }
function drvReopen() { const o = ui.drvSh || {}; if (o.k === 'd') { if ((S.drv || []).some(d => d.id === o.id)) drvOne(o.id); else $('modal').hidden = true; } else if (o.k === 'p') drvPick(o.id); else if (o.k === 'pv') drvOne(o.id); else drvSheet(o.id); }
function drvSheet(vid) { // kierowcy pojazdu: płace, zmiany, morale; przypisanie z rezerwy, zatrudnianie
  const u = S.veh.find(v => v.id == vid), m = $('modal'); if (!u) { m.hidden = true; return; }
  ui.drvSh = { k: 'v', id: u.id }; const ds = drvsOf(S, u), cc = LOC[u.home] ? LOC[u.home].cc : 'PL', lid = u.home, mw = minW(cc), mr = MINW[cc];
  keepScroll(m, 'drvS');
  const cover = ds.length ? (() => { let n = 0; for (let h = 0; h < 24; h++) if (ds.some(d => onSh(d, h + .5))) n++; return n; })() : 0;
  const res = drvFree(S).filter(d => katOk(d, u)), cands = drvPool(S).filter(c => katOk(c, u)).sort((a, b) => (a.cc !== cc) - (b.cc !== cc) || km(a.lid, lid) - km(b.lid, lid)).slice(0, 6);
  m.innerHTML = `<div class="sheet bzDet drvS"><div class="row"><b class="grow" style="font-size:19px">👤 Kierowcy — ${uName(u, false)}</b><button class="btn s" data-a="close">Zamknij</button></div>
    <div class="mut small" style="margin:4px 0 10px">Pojazd jeździ tylko, gdy któryś kierowca ma zmianę${ds.length ? ` — teraz ${cover} h na dobę` : ''}. Najwyżej ${DRV_MAX} kierowców, wymagane prawo jazdy kat. <b>${KATN(VKAT[u.k])}</b>. Minimalna stawka (${flag(cc)} ${esc(cName(cc))}): <b>${mL(mw, lid)}/h</b>${mr && mr[2] ? ' (brak ustawowej — wg układów zbiorowych)' : ''}.</div>
    ${ds.map(drvCardHtml).join('')}
    ${ds.length >= 2 ? `<button class="btn" style="width:100%;margin-top:4px" data-a="drvStd" data-id="${u.id}">🕐 Ułóż zmiany: ${SH_STD.slice(0, ds.length).map(shTxt).join(' · ')}</button>` : ''}
    ${ds.length ? `<button class="btn" style="width:100%;margin-top:6px" data-a="drvRotV" data-id="${u.id}" data-v="${ds.every(d => d.rot) ? 0 : 1}">🔄 ${ds.every(d => d.rot) ? 'Wyłącz rotację w tym aucie' : 'Włącz rotację wszystkim w tym aucie'}</button>${ds.some(d => d.rot) && !ds.every(d => d.rot) ? '<div class="mut small neg" style="margin-top:4px">Rotuje tylko część kierowców — mogą powstać dziury albo nakładki w zmianach.</div>' : ''}` : ''}
    ${ds.length < DRV_MAX && res.length ? `<label class="f" style="margin-top:12px">Przypisz z rezerwy</label>
      <div class="drvK">${res.map(d => `<button data-a="drvSet" data-id="${d.id}" data-v="${u.id}"><span class="av">${esc(d.n.slice(0, 1))}</span><span class="grow"><b>${esc(d.n)}</b><small>${drvLvl(d)} · kat. ${katTxt(d)} · zmiana ${shTxt(d.sh)} · ${mIc(d.m)} ${Math.round(d.m)}%</small></span><span class="hire">Przypisz</span></button>`).join('')}</div>` : ''}
    ${ds.length < DRV_MAX ? `<label class="f" style="margin-top:12px">Zatrudnij kierowcę${ds.length ? ` na zmianę ${['ranną', 'popołudniową', 'nocną'][Math.min(ds.length, 2)]} (${shTxt(nextSh(S, u))})` : ''}</label>
      <div class="drvK">${cands.map(c => `<button data-a="drvHire" data-id="${u.id}" data-v="${c.id}"><span class="av">${esc(c.n.slice(0, 1))}</span><span class="grow"><b>${esc(c.n)}</b><small>${drvLvl(c)} · ${yrTxt(c)} · kat. ${katTxt(c)} · ${esc(LOC[c.lid] ? LOC[c.lid].n : '')} · oczekuje ${mL(askIn(c, cc), lid)}/h</small></span><span class="hire">Zatrudnij</span></button>`).join('') || '<div class="mut small">Brak kandydatów z tą kategorią — dodaj ogłoszenie na praca.xyx.</div>'}</div>
      <button class="btn" style="width:100%;margin-top:8px" data-a="toPraca">🔎 Więcej kandydatów i ogłoszenia — praca.xyx</button>` : ''}
  </div>`;
}
function drvOne(id) { // jeden kierowca: pojazd, płaca, zmiana
  const d = (S.drv || []).find(x => x.id == id), m = $('modal'); if (!d) { m.hidden = true; return; }
  ui.drvSh = { k: 'd', id: d.id }; keepScroll(m, 'drvS');
  const opts = S.veh.filter(u => u.id === d.vid || (katOk(d, u) && drvsOf(S, u).length < DRV_MAX)).sort((a, b) => km(a.home, drvLid(d)) - km(b.home, drvLid(d)));
  m.innerHTML = `<div class="sheet bzDet drvS"><div class="row"><b class="grow" style="font-size:19px">👤 ${esc(d.n)}</b><button class="btn s" data-a="close">Zamknij</button></div>
    <div class="mut small" style="margin:4px 0 10px">${d.age ? `${d.age} ${pl(d.age, 'rok', 'lata', 'lat')} · ` : ''}prawo jazdy kat. ${katTxt(d)}${d.lid && LOC[d.lid] ? ` · mieszka: ${esc(LOC[d.lid].n)}` : ''}</div>
    <label class="f">Pojazd</label><select data-in="drvV" data-id="${d.id}"><option value="">🪑 Rezerwa (bez pojazdu — płaca za zmianę leci dalej)</option>${opts.map(u => `<option value="${u.id}" ${u.id === d.vid ? 'selected' : ''}>${uIc(u, false)} ${uName(u, false)} (${esc(LOC[u.home] ? LOC[u.home].n : '?')}) · ${drvsOf(S, u).length}/${DRV_MAX}</option>`).join('')}</select>
    ${S.veh.some(u => !katOk(d, u)) ? `<div class="mut small" style="margin-top:4px">Bez kat. ${KAT[katOf(d)] < 1 ? 'C nie poprowadzi ciężarówek ani TIR-ów' : 'C+E nie poprowadzi TIR-ów'}.</div>` : ''}
    <div style="margin-top:12px">${drvCardHtml(d)}</div>
    <button class="btn" style="width:100%;margin-top:10px" data-a="toKadry" data-id="${d.id}">🪪 Pełna karta w panelu pracownika</button></div>`;
}
function drvPick(vid) { // wybór kierowcy do pojazdu
  const u = S.veh.find(v => v.id == vid), m = $('modal'); if (!u) { m.hidden = true; return; }
  ui.drvSh = { k: 'p', id: u.id }; keepScroll(m, 'drvS');
  const all = (S.drv || []).filter(d => d.vid !== u.id), ok = all.filter(d => katOk(d, u)), full = drvsOf(S, u).length >= DRV_MAX;
  const row = d => { const v = S.veh.find(x => x.id === d.vid);
    return `<button class="${v ? 'used' : ''}" data-a="drvSet" data-id="${d.id}" data-v="${u.id}" ${full ? 'disabled' : ''}><span class="av">${esc(d.n.slice(0, 1))}</span><span class="grow"><b>${esc(d.n)}</b>${v ? `<span class="asg">${uIc(v, false)} przypisany: ${uName(v, false)}</span>` : ''}<small>${drvLvl(d)} · kat. ${katTxt(d)} · ${shTxt(d.sh)} · ${mIc(d.m)} ${Math.round(d.m)}%</small></span><span class="hire">${v ? 'Przenieś' : 'Przypisz'}</span></button>`; };
  const res = ok.filter(d => d.vid == null), oth = ok.filter(d => d.vid != null).sort((a, b) => km(drvLid(a), u.home) - km(drvLid(b), u.home)), no = all.filter(d => !katOk(d, u));
  m.innerHTML = `<div class="sheet bzDet drvS"><div class="row"><b class="grow" style="font-size:19px">Kierowca do: ${uIc(u, false)} ${uName(u, false)}</b><button class="btn s" data-a="close">Zamknij</button></div>
    <div class="mut small" style="margin:4px 0 10px">Wymagane prawo jazdy kat. <b>${KATN(VKAT[u.k])}</b> · ${drvsOf(S, u).length}/${DRV_MAX} kierowców${full ? ' — najpierw odepnij jednego' : ''}.</div>
    ${res.length ? `<label class="f">🪑 Rezerwa — wolni (${res.length})</label><div class="drvK">${res.map(row).join('')}</div>` : ''}
    ${oth.length ? `<label class="f" style="margin-top:12px">🚛 Już przypisani do innych aut (${oth.length})</label><div class="drvK">${oth.map(row).join('')}</div>` : ''}
    ${!res.length && !oth.length ? '<div class="bzEmpty"><b>Nie masz wolnych kierowców z tą kategorią</b></div>' : ''}
    ${no.length ? `<div class="mut small" style="margin-top:8px">Bez wymaganej kategorii: ${no.map(d => esc(d.n)).join(', ')}</div>` : ''}
    <div class="btns" style="margin-top:12px"><button class="btn p" style="flex:1" data-a="drvEd" data-id="${u.id}">Zatrudnij nowego</button><button class="btn" style="flex:1" data-a="toPraca">praca.xyx</button></div></div>`;
}
function drvVRow(u) { // pojazd: 2 miejsca na kierowców + pasek 24 h
  const ds = drvsOf(S, u), on = drvOn(S, u), hn = Math.floor(clockH(S)) % 24;
  let cov = 0; const cells = Array.from({ length: 24 }, (_, h) => { const i = ds.findIndex(d => onSh(d, h + .5)); if (i >= 0) cov++; return `<i class="${i < 0 ? '' : 'd' + i}${h === hn ? ' now' : ''}"></i>`; }).join('');
  return `<div class="drvV ${ds.length ? '' : 'none'}"><div class="row"><span class="vi">${uIc(u, false)}</span><span class="grow"><b>${uName(u, false)}</b><small>kat. ${KATN(VKAT[u.k])} · ${ds.length ? `jeździ ${cov} h na dobę${on ? '' : otNow(S, u) ? ' · <span class="yel">🕐 nadgodziny — wraca do bazy</span>' : ' · teraz poza zmianą'}` : '<span class="neg">stoi — brak kierowcy</span>'}</small></span></div>
    <div class="drvSl">${[0, 1, 2].map(i => { const d = ds[i]; return d ? `<button class="sl d${i}" data-a="drvOne" data-id="${d.id}"><b>${esc(shortN(d.n))}</b><small>${shTxt(d.sh)}</small><small>${mIc(d.m)} ${Math.round(d.m)}%</small></button>` : `<button class="sl add" data-a="drvPick" data-id="${u.id}">+ ${i ? SH_N[i] : 'Przypisz'}</button>`; }).join('')}</div>
    <div class="h24">${cells}</div><div class="h24l"><span>0</span><span>6</span><span>12</span><span>18</span><span>24</span></div></div>`;
}
function vDrivers() { // Transport → Kierowcy
  const ds = S.drv || [], free = drvFree(S), noD = S.veh.filter(u => !drvsOf(S, u).length), cost = ds.reduce((a, d) => a + dayCost(d.w, d.sh), 0), am = ds.length ? ds.reduce((a, d) => a + d.m, 0) / ds.length : 0;
  let h = `<div class="fstat"><div><b>${ds.length}</b><span>kierowców</span></div><div><b>${free.length}</b><span>w rezerwie</span></div><div class="${noD.length ? 'bad' : ''}"><b>${noD.length}</b><span>bez kierowcy</span></div></div>`;
  h += `<div class="fab"><button class="btn p" data-a="toPraca">🔎 praca.xyx</button>${free.length && noD.some(u => free.some(d => katOk(d, u))) ? '<button class="btn b" data-a="drvAuto">⚡ Przydziel rezerwę</button>' : `<button class="btn b" data-a="jobNew">📋 Ogłoszenie o pracę</button>`}</div>`;
  h += `<button class="btn kpLink" data-a="toKadry">🪪 Panel pracownika — kadry.xyx</button>`;
  h += `<div class="mut small" style="margin:0 2px 10px">Płace ${mH(cost)} na dobę${ds.length ? ` · średnie morale ${mIc(am)} ${Math.round(am)}%` : ''}. Pojazd rusza tylko w godzinach zmiany przypisanego kierowcy (kolorowe pola na pasku; do 3 zmian: ranna, popołudniowa, nocna). Po końcu zmiany kierowca kończy kurs i wraca do bazy — to nadgodziny, +25%. Praca 22:00–6:00 +25%. Kierowcy w rezerwie też dostają płacę za zmianę.</div>`;
  const otV = S.veh.filter(u => otNow(S, u)), otH = ds.reduce((a, d) => a + (d.otD || 0), 0);
  if (otV.length || otH) h += `<div class="card hint row"><span class="grow small">🕐 Nadgodziny${otV.length ? ` teraz: ${otV.map(u => uName(u, false)).join(', ')} (wraca do bazy)` : ''}${otH ? `${otV.length ? ' · ' : ''}dziś ${otH} h` : ''} · +25%</span></div>`;
  const jobsOn = (S.jobs || []).filter(a => a.st === 'on'), apps = jobsOn.reduce((a, j) => a + (j.apps || []).length, 0);
  if (msgNew(S)) h += `<div class="card hint row"><span class="grow small">✉️ ${msgNew(S)} ${pl(msgNew(S), 'wiadomość', 'wiadomości', 'wiadomości')} od pracowników — odpowiedz, żeby poprawić morale.</span><button class="btn s p" data-a="toKadry" data-v="msg">Czytaj</button></div>`;
  if (apps) h += `<div class="card hint row"><span class="grow small">📨 Masz ${apps} ${pl(apps, 'zgłoszenie', 'zgłoszenia', 'zgłoszeń')} do pracy.</span><button class="btn s p" data-a="toPraca" data-v="app">Zobacz</button></div>`;
  if (free.length) h += `<details class="vgrp" data-k="drvRes" ${dOpen('drvRes', true) ? 'open' : ''}><summary><span class="gi">🪑</span><span class="grow"><b>Rezerwa</b><small>${free.length} ${pl(free.length, 'kierowca', 'kierowców', 'kierowców')} bez pojazdu</small></span></summary>
    ${free.map(d => `<div class="drvRow"><span class="av">${esc(d.n.slice(0, 1))}</span><span class="grow" data-a="drvOne" data-id="${d.id}" role="button"><b>${esc(d.n)}</b><small>${drvLvl(d)} · ${katB(d)} · ${shTxt(d.sh)} · ${mIc(d.m)} ${Math.round(d.m)}%</small></span><button class="btn s p" data-a="drvPickV" data-id="${d.id}">Przypisz</button></div>`).join('')}</details>`;
  if (!S.veh.length) return h + `<div class="card"><b>Nie masz jeszcze pojazdów</b><div class="mut small" style="margin-top:4px">Kup pojazd w zakładce Pojazdy, potem przypisz mu kierowcę.</div></div>`;
  const homes = [...new Set(S.veh.map(u => u.home))].sort((a, b) => (LOC[a] ? LOC[a].n : '').localeCompare(LOC[b] ? LOC[b].n : '', 'pl'));
  for (const hm of homes) { const vs = S.veh.filter(u => u.home === hm), nn = vs.filter(u => !drvsOf(S, u).length).length;
    h += `<details class="vgrp" data-k="dg${hm}" ${dOpen('dg' + hm, true) ? 'open' : ''}><summary><span class="gi">🅿️</span><span class="grow"><b>Garaż ${esc(LOC[hm] ? LOC[hm].n : '?')}</b><small>${vs.length} ${pl(vs.length, 'pojazd', 'pojazdy', 'pojazdów')}${nn ? ` · <span class="neg">${nn} bez kierowcy</span>` : ''}</small></span></summary>${vs.map(drvVRow).join('')}</details>`; }
  return h;
}
function drvPickV(id) { // wybór pojazdu dla kierowcy
  const d = (S.drv || []).find(x => x.id == id), m = $('modal'); if (!d) { m.hidden = true; return; }
  ui.drvSh = { k: 'pv', id: d.id }; keepScroll(m, 'drvS');
  const vs = S.veh.filter(u => katOk(d, u) && drvsOf(S, u).length < DRV_MAX && u.id !== d.vid).sort((a, b) => drvsOf(S, a).length - drvsOf(S, b).length || km(a.home, drvLid(d)) - km(b.home, drvLid(d)));
  m.innerHTML = `<div class="sheet bzDet drvS"><div class="row"><b class="grow" style="font-size:19px">Pojazd dla: ${esc(d.n)}</b><button class="btn s" data-a="close">Zamknij</button></div>
    <div class="mut small" style="margin:4px 0 10px">Prawo jazdy kat. ${katTxt(d)} · zmiana ${shTxt(d.sh)}.</div>
    <div class="drvK">${vs.map(u => { const o = drvsOf(S, u); return `<button data-a="drvSet" data-id="${d.id}" data-v="${u.id}"><span class="av">${uIc(u, false)}</span><span class="grow"><b>${uName(u, false)}</b><small>${esc(LOC[u.home] ? LOC[u.home].n : '?')} · ${o.length ? `jest już: ${o.map(x => `${esc(shortN(x.n))} ${shTxt(x.sh)}`).join(', ')}` : '<span class="neg">bez kierowcy</span>'}</small></span><span class="hire">Przypisz</span></button>`; }).join('') || '<div class="bzEmpty"><b>Brak wolnych miejsc w pojazdach z tą kategorią</b></div>'}</div></div>`;
}
function vKadry() { // Firma → Kadry: podsumowanie (przypisywanie: Transport → Kierowcy)
  const ds = S.drv || [], noD = S.veh.filter(u => !drvsOf(S, u).length), cost = ds.reduce((a, d) => a + dayCost(d.w, d.sh), 0), am = ds.length ? ds.reduce((a, d) => a + d.m, 0) / ds.length : 0;
  let h = `<div class="fstat"><div><b>${ds.length}</b><span>kierowców</span></div><div><b>${mH(cost)}</b><span>płace na dobę</span></div><div><b>${ds.length ? `${mIc(am)} ${Math.round(am)}%` : '—'}</b><span>średnie morale</span></div></div>`;
  h += `<div class="fab"><button class="btn p" data-a="toDrv">👥 Przypisz kierowców</button><button class="btn b" data-a="toPraca">🔎 praca.xyx</button></div><button class="btn kpLink" data-a="toKadry">🪪 Panel pracownika — kadry.xyx</button>`;
  if (noD.length) h += `<div class="warn">${noD.length} ${pl(noD.length, 'pojazd stoi', 'pojazdy stoją', 'pojazdów stoi')} bez kierowcy: ${noD.slice(0, 4).map(u => `<button class="lnk" data-a="drvPick" data-id="${u.id}">${uName(u, false)}</button>`).join(', ')}${noD.length > 4 ? '…' : ''}</div>`;
  h += `<div class="mut small" style="margin:8px 0">Płacisz za każdą godzinę zmiany; 22:00–6:00 +25%, nadgodziny (dokończenie kursu i powrót do bazy po zmianie) +25%. Morale spada, gdy płaca jest poniżej oczekiwań (rosną z doświadczeniem) albo zmiana trwa ponad 8 h. Przy niskim morale kierowca jedzie wolniej, pali więcej, a poniżej 30% może odejść.</div>`;
  h += ds.map(d => { const u = S.veh.find(v => v.id === d.vid); return `<div class="drvRow card"><span class="av">${esc(d.n.slice(0, 1))}</span><span class="grow" data-a="drvOne" data-id="${d.id}" role="button"><b>${esc(d.n)}</b><small>${u ? `${uIc(u, false)} ${uName(u, false)}` : '🪑 rezerwa'} · ${shTxt(d.sh)} · ${mL(d.w, drvLid(d))}/h</small></span><span class="mor ${d.m < 30 ? 'bad' : d.m < 50 ? 'mid' : ''}">${mIc(d.m)} ${Math.round(d.m)}%</span></div>`; }).join('');
  return h;
}
// ----- strona praca.xyx -----
const PRCAT = [['all', 'Kandydaci', '👤'], ['pl', 'Z innych firm', '🏢'], ['ce', 'Kat. C+E', '🚛'], ['exp', 'Doświadczeni', '⭐'], ['ads', 'Moje ogłoszenia', '📋'], ['app', 'Zgłoszenia', '📨']];
const prHqs = () => Object.keys(S.L).length ? Object.keys(S.L) : [S.hl];
const prDist = lid => Math.min(...prHqs().map(h => km(h, lid)));
function prList() {
  const cat = ui.prC || 'all', q = (ui.prQ || '').trim().toLowerCase(), me = USER && USER.uid;
  let it = cat === 'app' ? (S.jobs || []).filter(a => a.st === 'on').flatMap(a => (a.apps || []).map(c => ({ ...c, src: 'app', job: a.id }))) : [...drvPool(S), ...PR.filter(x => x.uid !== me).map(prCand)];
  if (cat === 'pl') it = it.filter(c => c.src === 'pl'); else if (cat === 'ce') it = it.filter(c => c.kat === 'CE'); else if (cat === 'exp') it = it.filter(c => drvYrs(c) >= 6);
  if (q) it = it.filter(c => [c.n, LOC[c.lid] && LOC[c.lid].n, drvLvl(c), c.prev, 'kat ' + katTxt(c)].some(t => t && String(t).toLowerCase().includes(q)));
  for (const c of it) c.km = LOC[c.lid] ? prDist(c.lid) : 0;
  const so = ui.prS || 'exp';
  return it.sort(so === 'cheap' ? (a, b) => a.ask - b.ask : so === 'near' ? (a, b) => a.km - b.km : so === 'new' ? (a, b) => (b.t || 0) - (a.t || 0) : (a, b) => b.x - a.x);
}
function prRow(c) {
  return `<div class="ktC prC" data-a="prOpen" data-id="${esc(c.id)}" data-s="${c.src}" role="button" tabindex="0"><span class="av ${c.src === 'pl' ? 'pl' : ''}">${esc(c.n.slice(0, 1))}</span>
    <div class="grow"><b>${esc(c.n)}, ${c.age} ${pl(c.age, 'rok', 'lata', 'lat')}</b><small>${drvLvl(c)} · ${yrTxt(c)} · ${katB(c)}</small>
      <small>${c.src === 'pl' ? '🏢 ' : ''}${esc(LOC[c.lid] ? LOC[c.lid].n : '?')} ${flag(c.cc)} · ${c.km < 1 ? 'u Ciebie' : kmTxt(c.km)}${c.prev ? ` · ${c.src === 'pl' ? 'z firmy ' : ''}${esc(c.prev)}` : ' · pierwsza praca'}</small></div>
    <div class="ktP"><b>${mL(c.ask, c.lid)}<span class="ktU">/h</span></b>${c.src === 'pl' ? `<small>${c.why === 'quit' ? 'odszedł sam' : 'zwolniony'}</small>` : c.src === 'app' ? '<small class="pos">zgłoszenie</small>' : ''}</div></div>`;
}
function jobCard(a) {
  const apps = (a.apps || []).length, perm = a.until == null && a.st === 'on';
  return `<div class="card jobC"><div class="row"><b class="grow">📋 ${esc(jobTitle(a))}</b><span class="${a.st === 'on' ? 'pos' : 'mut'} small">${perm ? `na stałe · ${mL(JOB_FEE, a.lid)}/dobę` : a.st === 'on' ? `jeszcze ${durTxt(Math.max(0, a.until - S.clock))}` : 'zakończone'}</span></div>
    <div class="mut small" style="margin-top:4px">${mL(a.w, a.lid)}/h · zmiana ${shTxt(a.sh)} (${shLen(a.sh)} h)${a.minY ? ` · min. ${a.minY} ${pl(a.minY, 'rok', 'lata', 'lat')} doświadczenia` : ''} · ${a.auto ? 'do aut bez kierowcy' : 'do rezerwy'}</div>
    <div class="row" style="margin-top:8px;gap:6px"><span class="grow small">Zatrudniono <b>${a.got || 0}/${a.n}</b> · zgłoszeń czeka: <b>${apps}</b></span>${a.st === 'on' && apps ? '<button class="btn s p" data-a="prC" data-v="app">Zgłoszenia</button>' : ''}${a.st === 'on' ? `<button class="btn s" data-a="jobEnd" data-id="${a.id}">${ui.bzArm === 'j' + a.id ? 'Na pewno?' : 'Zakończ'}</button>` : ''}</div></div>`;
}
const prCntTxt = n => `${n.toLocaleString('pl-PL')} ${pl(n, 'osoba', 'osoby', 'osób')}`;
function vPracaSite() {
  if (DB && !ui.prUnsub) listenPr();
  const cat = ui.prC || 'all', jobsOn = (S.jobs || []).filter(a => a.st === 'on'), napp = jobsOn.reduce((a, j) => a + (j.apps || []).length, 0);
  let h = `<div class="bzTop"><div class="bzLogo">praca<span>.xyx</span></div><button class="bzAdd" data-a="jobNew">+ Dodaj ogłoszenie</button></div>`;
  h += `<label class="bzSearch"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 3a7 7 0 0 1 5.6 11.2l5.1 5.1-1.4 1.4-5.1-5.1A7 7 0 1 1 10 3Zm0 2a5 5 0 1 0 0 10 5 5 0 0 0 0-10Z"/></svg><input data-pq placeholder="Szukaj: imię, miasto, kat. C+E, firma" value="${esc(ui.prQ || '')}" enterkeyhint="search"></label>
    <div class="bzCats">${PRCAT.map(([id, n, i]) => `<button class="${id === cat ? 'on' : ''}" data-a="prC" data-v="${id}"><i>${i}</i><span>${n}${id === 'app' && napp ? ` (${napp})` : ''}</span></button>`).join('')}</div>`;
  if (cat === 'ads') {
    const js = (S.jobs || []).slice().sort((a, b) => (a.st !== 'on') - (b.st !== 'on') || b.t0 - a.t0);
    return h + `<div class="bzBar"><b>${js.length} ${pl(js.length, 'ogłoszenie', 'ogłoszenia', 'ogłoszeń')}</b></div>` + (js.map(jobCard).join('') || `<div class="bzEmpty"><b>Nie masz ogłoszeń o pracę</b><span class="mut small">Ogłoszenie przyciąga kandydatów — im lepsza płaca i krótsza zmiana, tym więcej zgłoszeń.</span><button class="btn p s" data-a="jobNew">Dodaj ogłoszenie</button></div>`);
  }
  const it = prList();
  h += `<div class="bzBar"><b id="prCnt">${prCntTxt(it.length)}</b>${cat === 'app' ? '' : `<select data-in="prS" aria-label="Sortuj">${[['exp', 'Najbardziej doświadczeni'], ['cheap', 'Najtańsi'], ['near', 'Najbliżej'], ['new', 'Najnowsi']].map(([k, n]) => `<option value="${k}" ${k === (ui.prS || 'exp') ? 'selected' : ''}>${n}</option>`).join('')}</select>`}</div>`;
  if (cat === 'pl') h += `<div class="bzNote ai">Kierowcy zwolnieni przez innych graczy albo tacy, którzy od nich odeszli — z całym doświadczeniem. Ogłoszenie wisi 7 dni.</div>`;
  if (cat === 'app' && !it.length) return h + `<div class="bzEmpty"><b>Brak zgłoszeń</b><span class="mut small">${jobsOn.length ? 'Kandydaci zgłaszają się z czasem — wyższa płaca przyspiesza.' : 'Dodaj ogłoszenie o pracę, a kandydaci zaczną się zgłaszać.'}</span>${jobsOn.length ? '' : '<button class="btn p s" data-a="jobNew">Dodaj ogłoszenie</button>'}</div>`;
  h += `<div id="prRes" class="ktL">${it.slice(0, (ui.prMore || 1) * 40).map(prRow).join('') || '<div class="bzEmpty"><b>Nikt nie pasuje</b></div>'}</div>`;
  if (it.length > (ui.prMore || 1) * 40) h += `<button class="btn" style="width:100%;margin-top:8px" data-a="prMore">Pokaż więcej (${it.length - (ui.prMore || 1) * 40})</button>`;
  return h;
}
function cvFind(id, s) {
  if (s === 'pl') { const x = PR.find(p => 'p:' + p.id === id); return x && prCand(x); }
  if (s === 'app') { for (const a of S.jobs || []) { const c = (a.apps || []).find(c => c.id === id); if (c) return { ...c, src: 'app', job: a.id }; } return null; }
  return drvPool(S).find(c => c.id === id) || null;
}
function cvOpen(id, s) { // CV kandydata + zatrudnienie
  const c = cvFind(id, s), m = $('modal'); if (!c || !LOC[c.lid]) { m.hidden = true; toast('Ta osoba już nie szuka pracy'); return; }
  const N = ui.cv && ui.cv.id === id ? ui.cv : (ui.cv = { id, s, vid: '', h0: 6, len: 8, w: null });
  keepScroll(m, 'cvS');
  const vs = S.veh.filter(u => katOk(c, u) && drvsOf(S, u).length < DRV_MAX).sort((a, b) => !drvsOf(S, a).length === !drvsOf(S, b).length ? km(a.home, c.lid) - km(b.home, c.lid) : drvsOf(S, a).length - drvsOf(S, b).length);
  if (N.vid && !vs.some(u => u.id == N.vid)) N.vid = '';
  const u = N.vid ? S.veh.find(v => v.id == N.vid) : null, cc = u && LOC[u.home] ? LOC[u.home].cc : c.cc, cur = curOfCC(cc), lid = u ? u.home : c.lid, ask = askIn(c, cc), mw = minW(cc);
  const w = N.w != null ? (+String(N.w).replace(',', '.') || 0) / rate(cur) : ask, sh = [N.h0, (N.h0 + N.len) % 24], y = drvYrs(c), prem = Math.round((ask / mw - 1) * 100);
  const dk = prDist(c.lid), job = s === 'app' ? (S.jobs || []).find(a => a.id === c.job) : null, refuse = w < ask * .9, low = w < mw - 1e-9;
  const can = ['Dostawczy', 'Ciężarówka', 'TIR'].slice(0, KAT[katOf(c)] + 1).join(', ');
  m.innerHTML = `<div class="sheet bzDet cvS"><div class="row bzCrumb"><span class="grow">praca › ${s === 'pl' ? 'z innej firmy' : s === 'app' ? 'zgłoszenie' : 'kandydat'}</span><button class="btn s" data-a="close">Zamknij</button></div>
    <div class="cvHero"><span class="av ${s === 'pl' ? 'pl' : ''}">${esc(c.n.slice(0, 1))}</span><div><b>${esc(c.n)}</b><small>${c.age} ${pl(c.age, 'rok', 'lata', 'lat')} · ${esc(LOC[c.lid].n)} ${flag(c.cc)} · ${dk >= 1 ? kmTxt(dk) + ' od Ciebie' : 'u Ciebie'}</small></div></div>
    <div class="bzPrice">${mL(ask, lid)}<small style="font-size:16px;color:var(--mut)"> /h oczekuje</small></div>
    <div class="bzCheck ${prem <= 10 ? 'good' : prem > 40 ? 'high' : 'ok'}"><b>${prem > 0 ? `+${prem}% ponad minimalną` : 'Za minimalną krajową'}</b><span>Minimalna (${flag(cc)} ${esc(cName(cc))}): ${mL(mw, lid)}/h</span></div>
    <h3>CV</h3><div class="bzParams">${[['Doświadczenie', `${drvLvl(c)} · ${yrTxt(c)}`], ['Prawo jazdy', `kat. ${katTxt(c)}`], ['Poprowadzi', can], ['Ostatnio', c.prev ? esc(c.src === 'pl' ? `${c.prev} (gracz)` : c.prev) : 'pierwsza praca'],
      ['Jazda', y >= .5 ? `${(.4 * y).toFixed(1).replace('.', ',')}% szybciej` : 'bez zmian'], ['Paliwo', y >= .5 ? `${(.6 * y).toFixed(1).replace('.', ',')}% mniej` : 'bez zmian']].map(([a, b]) => `<span><i>${a}</i>${b}</span>`).join('')}</div>
    ${c.src === 'pl' ? `<div class="bzDesc">${c.why === 'quit' ? 'Odszedł z firmy' : 'Zwolniony z firmy'} <b>${esc(c.prev)}</b>. Wchodzi z całym doświadczeniem.</div>` : ''}
    ${job ? `<h3>Zgłoszenie</h3><div class="bzDesc">Na ogłoszenie „${esc(jobTitle(job))}”: ${mL(job.w, job.lid)}/h, zmiana ${shTxt(job.sh)}${job.w < ask * .99 ? ' — <span class="neg">trochę poniżej jego oczekiwań, morale będzie niższe</span>' : ''}.</div>
      <div class="btns bzAct"><button class="btn p bzBuy" data-a="jobAcc" data-id="${job.id}" data-v="${esc(c.id)}">Zatrudnij na warunkach ogłoszenia</button><button class="btn" data-a="jobRej" data-id="${job.id}" data-v="${esc(c.id)}">Odrzuć</button></div>` : `
    <h3>Zatrudnij</h3>
    <label class="f">Pojazd</label><select data-in="cvV"><option value="">🪑 Rezerwa — przypiszesz później</option>${vs.map(v => `<option value="${v.id}" ${v.id == N.vid ? 'selected' : ''}>${uIc(v, false)} ${uName(v, false)} (${esc(LOC[v.home] ? LOC[v.home].n : '?')}) · ${drvsOf(S, v).length ? 'druga zmiana' : 'bez kierowcy'}</option>`).join('')}</select>
    <div class="row" style="gap:10px"><div class="grow"><label class="f">Zmiana od</label><select data-in="cvH0">${Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${h === N.h0 ? 'selected' : ''}>${hhmm(h)}</option>`).join('')}</select></div>
      <div class="grow"><label class="f">Długość</label><select data-in="cvLen">${[4, 6, 8, 10, 12].map(n => `<option value="${n}" ${n === N.len ? 'selected' : ''}>${n} h${n > 8 ? ' (morale ↓)' : ''}</option>`).join('')}</select></div></div>
    <div class="mut small" style="margin-top:4px">Zmiana ${shTxt(sh)}</div>
    <label class="f">Płaca (${cur}/h)</label><input type="number" inputmode="decimal" step="0.1" min="${(mw * rate(cur)).toFixed(2)}" data-in="cvW" value="${(w * rate(cur)).toFixed(2)}">
    <div class="chips">${[['minimalna', mw], ['oczekuje', ask], ['+10%', ask * 1.1]].map(([n, v]) => `<button data-a="cvWset" data-v="${(v * rate(cur)).toFixed(2)}">${n} · ${mL(v, lid)}</button>`).join('')}</div>
    <div class="bzInfoBox">${low ? `<span class="neg">Nie można płacić mniej niż minimalna krajowa (${mL(mw, lid)}/h).</span>` : refuse ? `<span class="neg">Odmówi — chce co najmniej ${mL(ask * .9, lid)}/h.</span>` : w < ask * .99 ? 'Przyjmie, ale płaca poniżej oczekiwań obniży morale.' : 'Przyjmie ofertę.'} Koszt: <b>${mL(dayCost(w, sh), lid)}</b> na dobę${nightH(sh) ? ` (${nightH(sh)} h nocnych +25%)` : ''}.</div>
    <div class="btns"><button class="btn p" style="flex:1;min-height:50px" data-a="cvHire" ${refuse || low ? 'disabled' : ''}>Zatrudnij${u ? ` → ${uName(u, false)}` : ' do rezerwy'}</button></div>`}
  </div>`;
}
function jobNewSheet() {
  const J = ui.jb || (ui.jb = {}), m = $('modal'), own = Object.keys(S.L).length ? Object.keys(S.L) : [S.hl];
  if (!own.includes(J.lid)) J.lid = own[0];
  J.kat = J.kat || 'B'; J.minY = J.minY ?? 0; J.h0 = J.h0 ?? 6; J.len = J.len ?? 8; J.n = J.n ?? 1; J.days = J.days ?? 3; J.auto = J.auto ?? 1;
  const cc = LOC[J.lid].cc, cur = curOfCC(cc), mw = minW(cc); if (J.w == null) J.w = (mw * 1.1 * rate(cur)).toFixed(2);
  const w = (+String(J.w).replace(',', '.') || 0) / rate(cur), a = { cc, lid: J.lid, kat: J.kat, minY: J.minY, w, sh: [J.h0, (J.h0 + J.len) % 24] }, P = jobP(a), fee = JOB_FEE * (J.days || 1);
  keepScroll(m, 'jbS');
  m.innerHTML = `<div class="sheet bzDet jbS ktNew"><div class="row"><b class="grow" style="font-size:19px">Ogłoszenie o pracę</b><button class="btn s" data-a="close">Zamknij</button></div>
    <div class="mut small" style="margin:4px 0 8px">Kierowcy sami będą się zgłaszać — przyjmujesz albo odrzucasz w zakładce Zgłoszenia. Im lepsza płaca i krótsza zmiana, tym więcej i bardziej doświadczonych chętnych.</div>
    <label class="f">Gdzie</label><select data-in="jbL">${own.map(l => `<option value="${l}" ${l === J.lid ? 'selected' : ''}>${esc(LOC[l].n)} ${flag(LOC[l].cc)}</option>`).join('')}</select>
    <label class="f">Prawo jazdy</label><div class="seg3">${['B', 'C', 'CE'].map(k => `<button class="${k === J.kat ? 'on' : ''}" data-a="jbKat" data-v="${k}">kat. ${KATN(k)}</button>`).join('')}</div>
    <label class="f">Doświadczenie</label><select data-in="jbY">${[[0, 'bez wymagań'], [1, 'min. 1 rok'], [3, 'min. 3 lata'], [6, 'min. 6 lat'], [12, 'min. 12 lat']].map(([v, n]) => `<option value="${v}" ${v === J.minY ? 'selected' : ''}>${n}</option>`).join('')}</select>
    <label class="f">Płaca (${cur}/h)</label><input type="number" inputmode="decimal" step="0.1" min="${(mw * rate(cur)).toFixed(2)}" data-in="jbW" value="${esc(J.w)}">
    <div class="chips">${[['minimalna', 1], ['+10%', 1.1], ['+25%', 1.25], ['+50%', 1.5]].map(([n, k]) => `<button data-a="jbWset" data-v="${(mw * k * rate(cur)).toFixed(2)}">${n} · ${mL(mw * k, J.lid)}</button>`).join('')}</div>
    <div class="row" style="gap:10px"><div class="grow"><label class="f">Zmiana od</label><select data-in="jbH0">${Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${h === J.h0 ? 'selected' : ''}>${hhmm(h)}</option>`).join('')}</select></div>
      <div class="grow"><label class="f">Długość</label><select data-in="jbLen">${[4, 6, 8, 10, 12].map(n => `<option value="${n}" ${n === J.len ? 'selected' : ''}>${n} h</option>`).join('')}</select></div></div>
    <div class="row" style="gap:10px"><div class="grow"><label class="f">Ilu kierowców</label><select data-in="jbN">${[1, 2, 3, 4, 5, 8, 10].map(n => `<option value="${n}" ${n === J.n ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
      <div class="grow"><label class="f">Na ile dni</label><select data-in="jbD">${[1, 2, 3, 5, 7, 14, 30, 0].map(n => `<option value="${n}" ${n === J.days ? 'selected' : ''}>${n ? `${n} ${pl(n, 'dzień', 'dni', 'dni')}` : 'na stałe'}</option>`).join('')}</select></div></div>
    <label class="f">Zatrudnieni trafią</label><div class="seg3 q2"><button class="${J.auto ? 'on' : ''}" data-a="jbAuto" data-v="1">do aut bez kierowcy</button><button class="${J.auto ? '' : 'on'}" data-a="jbAuto" data-v="0">do rezerwy</button></div>
    <div class="bzInfoBox">${w < mw - 1e-9 ? `<span class="neg">Płaca poniżej minimalnej krajowej (${mL(mw, J.lid)}/h).</span>` : `${nightH(a.sh) ? `Zmiana ma ${nightH(a.sh)} h nocnych (22–6) — płacisz za nie +25%. ` : ''}Szacunkowo ok. <b>${Math.max(1, Math.round(P.p * 24))} ${pl(Math.max(1, Math.round(P.p * 24)), 'zgłoszenie', 'zgłoszenia', 'zgłoszeń')}</b> na dobę, doświadczenie do ok. ${Math.max(J.minY, Math.round(P.maxY))} lat${J.minY > P.maxY ? ' — <span class="neg">za ten wymóg płacisz za mało, chętnych będzie bardzo mało</span>' : ''}.`} ${J.days ? `Opłata za ogłoszenie: <b>${mL(fee, J.lid)}</b>.` : `Opłata: <b>${mL(JOB_FEE, J.lid)} za każdą dobę</b>, pobierana codziennie, aż zakończysz ogłoszenie albo zatrudnisz komplet.`}</div>
    <div class="btns"><button class="btn p" style="flex:1;min-height:50px" data-a="jobPost" ${w < mw - 1e-9 || !canL(J.lid, fee) ? 'disabled' : ''}>${canL(J.lid, fee) ? 'Opublikuj ogłoszenie' : `Za mało ${cur}`}</button></div></div>`;
}
function jobPost() {
  const J = ui.jb; if (!J || !LOC[J.lid]) return; const cc = LOC[J.lid].cc, cur = curOfCC(cc), w = (+String(J.w).replace(',', '.') || 0) / rate(cur), fee = JOB_FEE * (J.days || 1);
  if (w < minW(cc) - 1e-9) { toast('Płaca poniżej minimalnej krajowej'); return; } if (!canL(J.lid, fee)) { toast(`Za mało ${cur}`); return; }
  payC(S, cur, fee); fin(S, 'plac', -fee);
  const a = { id: S.nid++, cc, lid: J.lid, kat: J.kat, minY: J.minY, w, sh: [J.h0, (J.h0 + J.len) % 24], n: J.n, auto: !!J.auto, t0: S.clock, until: J.days ? S.clock + J.days * DAY : null, paid: S.clock + DAY, apps: [], got: 0, st: 'on' };
  (S.jobs = S.jobs || []).push(a); addNews(S, `📋 Opublikowano ogłoszenie „${jobTitle(a)}” — ${mL(w, a.lid)}/h, ${J.days ? `${J.days} ${pl(J.days, 'dzień', 'dni', 'dni')}` : 'na stałe'}`);
  $('modal').hidden = true; ui.jb = null; ui.tab = 'bazar'; ui.bzSite = 'pr'; ui.prC = 'ads'; toast('Ogłoszenie opublikowane'); save(); render(true);
}
// ================== SYMULACJA 1 GODZINY ==================
function prod(s, dt) { // produkcja i koszty za dt godzin
  const prodM = 1 + .08 * s.perk.prod, upkM = Math.max(.3, 1 - .07 * s.perk.upk), zzz = asleep(s); let upk = 0;
  if (zzz && !s.zzz) { s.zzz = 1; addNews(s, '💤 Doba bez logowania — fabryki stanęły. Pojazdy jeżdżą dalej, póki mają co wozić.'); }
  for (const lid in s.L) {
    const L = s.L[lid], need = fullNeed(s, lid); let u = 0, agc = 0;
    STC.delete(L); STP.delete(L); const SL = stores(L), PMp = {}, CM = cxMap(L); for (const st of SL) { const pid = stPlot(st, CM); if (pid != null) (PMp[pid] = PMp[pid] || []).push(st); } STC.set(L, SL); STP.set(L, { P: PMp, M: CM });
    try {
    if (!zzz) trFeed(s, lid, L);
    for (const b of L.bld) {
      const d = B[b.t]; if (!d) continue; b.cr = 0; b.waU = 0;
      if (b.off) { b.st = 'Zatrzymany'; continue; }
      if (zzz) { b.st = 'Uśpiony — doba bez logowania'; continue; }
      const pw = b.pw || 1, auto = b.auto !== false, ulga = (s.hour || 0) < START_H ? .5 : 1; wkFix(b, lid);
      const sf = staffF(b); if (sf <= 1e-4) { b.st = b.strike ? '✊ Strajk załogi — zakład stoi (kadry.xyx › Wiadomości)' : 'Stoi — brak pracowników (zatrudnij załogę)'; continue; }
      const k = capQ(b.t, b.l) * prodM * dt * pw * sf, ox = OPEX(b.t) * capQ(b.t, b.l) * upkM * dt * pw * ulga, own = 'b' + b.id;
      let f = 1, fa = 1; const miss = [], missG = [];
      for (const g in d.in || {}) { const r = locQ(L, b, g) / (d.in[g] * k); if (r < 1) { miss.push(G[g].n); missG.push(g); } f = Math.min(f, r); }
      if (f <= 1e-4) { const tw = trOf(L, b).filter(x => missG.includes(x.g)), t1 = tw.length ? Math.min(...tw.map(x => x.t)) : 0;
        b.st = tw.length ? `🚜 Czeka na dowóz z innej działki: ${[...new Set(tw.map(x => G[x.g].n.toLowerCase()))].join(', ')} — za ${durTxt(t1 - s.clock)}`
          : 'Stoi — brak: ' + missG.map(g => invOf(L, g) > 1e-6 ? `${G[g].n} (jest na innej działce — dowiezie wózek)` : `${G[g].n} (nie ma w tej miejscowości)`).join(', '); continue; }
      const ow = Object.entries(d.out).reduce((a, [g, v]) => a + v * G[g].w * locF(s, lid, d, g), 0);
      const nd = Object.keys(d.out).reduce((a, g) => Math.max(a, need[g] || 0), 0); // trasa czeka na pełny ładunek tego wyrobu
      if (auto) { // produkcja pod zbyt: od 2 h zapasu wyrobów w składzie zakładu zwalnia, przy 4 h staje; magazyn nie jest zapychany (chyba że trasa czeka na pełny ładunek)
        const st = stById(L, own), full = Math.max(4 * capQ(b.t, b.l) * prodM * Object.entries(d.out).reduce((a, [g, v]) => a + v * G[g].w, 0), nd * 1.25);
        const ph = st && full > 0 ? Object.keys(d.out).reduce((a, g) => a + (nd ? invOf(L, g) : st.inv[g] || 0) * G[g].w, 0) / full : 0;
        fa = clamp((1 - ph) / .5, 0, 1);
        if (fa <= 1e-3) { b.st = 'Czeka — towar nie schodzi (produkcja pod zbyt)'; continue; }
      }
      const room = stores(L).filter(st => st.id === own || ((!auto || nd) && st.k === 'm')).reduce((a, st) => a + stFreeOf(st), 0);
      if (room < ow * k * f) { f = Math.max(0, room / (ow * k)); if (f <= 1e-4) { b.st = auto ? 'Czeka — pełny skład zakładu' : 'Stoi — pełny skład i magazyn'; continue; } miss.push('miejsca w składzie'); }
      const lim = fa < f; f = Math.min(f, fa);
      { const tot = b.wk + (b.wa || 0), ag = Math.max(0, Math.min(b.wa || 0, tot * f - b.wk)); b.waU = ag; if (ag > 0) { const x = agHourCost(b, ag) * dt * ulga; agc += x; ekAdd(s, b, x); } } // agencja: tylko tylu, ilu trzeba do tej produkcji
      for (const g in d.in || {}) { takeLoc(L, b, g, d.in[g] * k * f); fq(s, 1, g, d.in[g] * k * f); }
      { const oo = {}; for (const g in d.out) { const q = d.out[g] * k * f * locF(s, lid, d, g); putL(L, g, q, own, auto && !nd, `${d.n} (produkcja)`, own); fq(s, 0, g, q); oo[g] = q; } ekAdd(s, b, ox * f, oo); }
      L.pc = (L.pc || 0) + ox * f; fin(s, 'prod', -ox * f); b.cr = dt > 0 ? ox * f / dt : 0; // koszt produkcji narasta, płatny raz na dobę (daily)
      if (f >= .995 && sf < .98) { b.st = `Praca ${Math.round(sf * pw * 100)}% — za mało ludzi (${b.wk}/${staffNeed(b)})`; continue; }
      b.st = f < .995 ? (lim ? `Praca ${Math.round(f * pw * 100)}% — pod zbyt, towar schodzi wolniej` : `Praca ${Math.round(f * pw * 100)}% — mało: ${miss.join(', ')}`) : '';
    }
    } finally { STC.delete(L); STP.delete(L); }
    if (L.port) { const x = PORT_UPK * upkM * dt; u += x; fin(s, 'port', -x); }
    for (const p of plots(L)) { const x = (plotCost(lid, p.sz) * PLOT_UPK * p.lv + (p.mg ? MAGC[p.sz] * MAG_UPK * p.mg : 0)) * upkM * dt; u += x; fin(s, 'dz', -x); const bs = L.bld.filter(b => b.p === p.id && B[b.t]); for (const b of bs) ekAdd(s, b, x / bs.length); }
    payC(s, curOf(lid), u); upk += u;
    if (agc > 0) { payC(s, curOf(lid), agc); fin(s, 'placa', -agc); }
  }
  s.upkA = (s.upkA || 0) + upk;
}
function daily(s) { // raz na dobę gry: produkcja z całej doby (suma faktycznej produkcji), utrzymanie zakładów i garaży (kwota jak wcześniej za godzinę)
  const upkM = Math.max(.3, 1 - .07 * s.perk.upk); let tot = 0, prd = 0;
  if (!asleep(s)) for (const cc in s.off || {}) { const o = s.off[cc]; if (!o || !LOC[o.lid]) continue; const r = offRent(o.lid); payC(s, curOf(o.lid), r); fin(s, 'biuro', -r); } // czynsz biur
  for (const lid in s.L) {
    const L = s.L[lid], z = asleep(s) ? 0 : L.bld.reduce((a, b) => { const x = B[b.t] ? cumCost(b.t, b.l) * .0002 * upkM : 0; if (x) ekAdd(s, b, x); return a + x; }, 0), /* uśpione fabryki bez utrzymania */ g = L.gar ? GAR_UPK * L.gar * upkM : 0, pc = L.pc || 0;
    L.pc = 0;
    if (z + g + pc > 0) { payC(s, curOf(lid), z + g + pc); fin(s, 'zakl', -z); fin(s, 'gar', -g); tot += z + g; prd += pc; }
  }
  s.upkD = tot;
  if (tot + prd > 0) addNews(s, `Rozliczenie doby: ${prd > .5 ? `produkcja ${mH(prd)}, ` : ''}${asleep(s) ? 'utrzymanie garaży (fabryki śpią)' : 'utrzymanie zakładów i garaży'} ${mH(tot)}`);
}
// przeglądy pojazdów: co 15 000 km olej silnikowy, filtry i przegląd (koszt w $, rośnie z ulepszeniami)
const SVC_KM = 15000, SVC = { van: 260, truck: 680, tir: 1050 };
const svcCost = u => Math.round(SVC[u.k] * (1 + .1 * (vLv(u) - 1)));
function hourly(s) { // raz na godzinę: rynki, kursy, AI, wydarzenia, kontrakty, sezon
  s.hour++;
  s.upk = (s.upkA || 0) + (s.upkD || 0) / 24; s.upkA = 0;
  drvHourly(s); wkHourly(s); jobsHourly(s);
  imTick(s);
  if (s.hour % 24 === 0) { daily(s); loanDaily(s); drvDaily(s); wkDaily(s); imStor(s); }
  if ((s.vg || []).length) grpTick(s);
  grantTick(s);
  s.fx = s.fx || {}; s.fxp = s.fxp || {};
  for (const c in FX0) { if (c === 'USD') continue; const f = s.fx[c] || 1; s.fx[c] = clamp(f * Math.exp((Math.random() + Math.random() + Math.random() - 1.5) * .004) + (1 - f) * .01, .7, 1.35); }
  if (s.hour % 24 === 0) s.fxp = { ...s.fx };
  // firmy odbijają (~4%/h)
  for (const fid in s.fm || {}) { const fm = s.fm[fid]; for (const g in fm) { fm[g] *= .94; if (Math.abs(fm[g]) < 1e-4) delete fm[g]; } if (!Object.keys(fm).length) delete s.fm[fid]; }
  if (s.hour % 24 === 0) for (const k in DFC) delete DFC[k];
  for (const g of GK) { const m = s.m[g]; m.sat *= .96; m.d = clamp(m.d + (1 - m.d) * .03 + rnd(-.015, .015), .5, 1.8); }
  for (const a of s.ai) { a.w *= 1 + a.r * rnd(.4, 1.6); if (Math.random() < .3) { const g = pick(GK); s.m[g].sat += SC(g) * rnd(0, .03) * (Math.random() < .3 ? -1 : 1); } }
  s.ev = s.ev.filter(e => e.until > s.hour);
  if (Math.random() < 1 / 60) randomEvent(s); // wydobycie na kontynencie; kryzysy i boomy cen — wspólne (crAct)
  crHourly(s);
  if (s.hour % 3 === 0) for (const g of GK) { const h = s.m[g].h; h.push(price(g, s)); if (h.length > 16) h.shift(); }
  s.fh = s.fh || []; s.fh.push(s.fc || {}); if (s.fh.length > 24) s.fh.shift(); s.fc = {};
  s.inc = finSum(s).op; // wynik operacyjny /h (bez inwestycji)
  ctCheck(s);
  if (s.hour % SEASON_H === 0) endSeason(s);
}
const HOUR = 36e5;
function advance(s, to) { // symulacja zdarzeniowa do chwili „to” (ms czasu gry, zob. gNow)
  if (!s.clock) s.clock = s.last || gNow();
  if (!s.hT) s.hT = s.clock + HOUR;
  const max = CATCH_MAX_H * HOUR;
  if (to - s.clock > max) { shiftTime(s, to - max - s.clock); s.skip = 1; }
  let guard = 0;
  while (s.clock < to && guard++ < 200000) {
    let t = Math.min(to, s.hT);
    for (const u of [...s.veh, ...s.ships]) if (u.st !== 'idle' && u.t1 > s.clock && u.t1 < t) t = u.t1;
    for (const lid in s.L) for (const x of s.L[lid].tr || []) if (x.t > s.clock && x.t < t) t = x.t; // dowóz między działkami
    const dt = (t - s.clock) / HOUR; if (dt > 0) prod(s, dt);
    s.clock = t; trArrive(s);
    for (const u of s.veh) if (u.st !== 'idle' && u.t1 <= t) arrive(s, u, false);
    for (const u of s.ships) if (u.st !== 'idle' && u.t1 <= t) arrive(s, u, true);
    if (t >= s.hT) { s.hT += HOUR; hourly(s); rtRetry(s); }
  }
  if (s.clock - (s.rtTry || 0) > 3e5) rtRetry(s);
}
function rtRetry(s) { s.rtTry = s.clock; for (const u of s.veh) if (u.st === 'idle' && u.r) routeNext(s, u, false); for (const u of s.ships) if (u.st === 'idle' && u.r) routeNext(s, u, true); }
const hour = s => { prod(s, 1); s.clock = (s.clock || gNow()) + HOUR; trArrive(s); s.hT = s.clock + HOUR; for (const u of [...s.veh, ...s.ships]) if (u.st !== 'idle' && u.t1 <= s.clock) arrive(s, u, !u.k); hourly(s); rtRetry(s); }; // test / zgodność
function randomEvent(s) { // wydobycie surowca na kontynencie (ceny — patrz kryzysy wspólne)
  const c = pick(CONT), raws = Object.keys(c.r), g = pick(raws), good = Math.random() < .45;
  s.ev.push({ c: c.id, g, f: good ? 1.5 : .5, until: s.hour + 48 });
  addNews(s, good ? `⛏️ ${c.n}: nowe złoża — wydobycie: ${G[g].n} +50% przez 2 dni` : `⛏️ ${c.n}: problemy w kopalniach — wydobycie: ${G[g].n} −50% przez 2 dni`);
}
function ranking(s = S) {
  const list = s.ai.map(a => ({ n: a.n, w: a.w, me: false }));
  list.push({ n: s.name, w: worth(s), me: true });
  return list.sort((a, b) => b.w - a.w);
}
function endSeason(s) {
  const r = ranking(s), pos = r.findIndex(x => x.me);
  const pp = SEASON_PP[pos] || 1;
  s.pp += pp; s.lastSeason = { season: s.season, pos: pos + 1, pp };
  addNews(s, `Koniec sezonu ${s.season}: miejsce ${pos + 1}. Nagroda: ${pp} pkt prestiżu.`);
  s.season++;
  s.ai = mkAI(Math.max(5000000, worth(s)), s.diff ?? 1);
  ui.seasonEnd = true;
}

// ================== SAMOUCZEK ==================
const hasB = t => Object.values(S.L).some(L => L.bld.some(b => b.t === t));
const hqInv = g => invOf(S.L[S.hl], g);
const TUT = [
  { t: 'Witaj, prezesie!', d: () => `${esc(S.name)} startuje w: ${LOC[S.hl].n} (${CN[S.hq].n}). Cel gry: zarabiać, budować coraz bardziej zaawansowane łańcuchy produkcji i wygrać sezon w rankingu. Pokażę Ci podstawy w kilku krokach.`, next: true },
  { t: 'Zakładka Budowa', d: 'Zakłady stawiasz w zakładce Budowa, na działkach w miastach i wsiach. Otwórz ją.', sel: () => ['[data-tab=budowa]'], done: () => ui.tab === 'budowa' },
  { t: 'Kup działkę', d: () => `Bez działki nic nie zbudujesz. Kup <b>średnią</b> działkę w: ${LOC[S.hl].n} i dotknij mapy, gdzie ma być (albo „Losowo”). Pojawi się płot.`,
    sel: () => ['[data-a=pbAuto]', '[data-a=plotPick][data-sz="1"]', '[data-a=plotBuy][data-sz="1"]', `.chips [data-a=bl][data-l=${S.hl}]`, '[data-tab=budowa]'], done: () => Object.values(S.L).some(L => (L.P || []).some(p => p.sz >= 1)) || hasB('farma') },
  { t: 'Pierwsza farma', d: () => `Farma produkuje zboże — najtańszy surowiec. Otwórz dział „Uprawa roślin” i zbuduj Farmę zboża na swojej działce.`,
    sel: () => ['[data-a=build][data-b=farma]', '[data-a=dep][data-v=uprawa]', '[data-a=dep][data-v=""]', `.chips [data-a=bl][data-l=${S.hl}]`, '[data-tab=budowa]'], done: () => hasB('farma') },
  { t: 'Poziom działki', d: 'Działka poziomu 1 mieści 1 budynek. Podnieś ją na poziom 2 — zmieści się drugi zakład.',
    sel: () => ['[data-a=pLv]', '[data-tab=budowa]'], done: () => Object.values(S.L).some(L => (L.P || []).some(p => p.lv >= 2)) || hasB('mlyn') },
  { t: 'Młyn', d: 'Młyn mieli 1,33 t zboża na 1 t mąki, a mąka jest prawie 2× droższa. Tak działają łańcuchy produkcji. Zbuduj Młyn (Branża spożywcza) na tej samej działce.',
    sel: () => ['[data-a=build][data-b=mlyn]', '[data-a=dep][data-v=spoz]', '[data-a=dep][data-v=""]', `.chips [data-a=bl][data-l=${S.hl}]`, '[data-tab=budowa]'], done: () => hasB('mlyn') },
  { t: 'Produkcja trwa', d: () => `Gra toczy się w czasie rzeczywistym: 1 h gry = 1 h, zakłady pracują też, gdy gra jest zamknięta. Na start młyn ma pierwszą partię mąki: ${qty(Math.min(2, hqInv('maka')))} / 2 t.`,
    done: () => hqInv('maka') >= 2 || S.tut.sold },
  { t: 'Magazyn', d: 'Zakłady trzymają tylko ~4 h produkcji — potem stają. Kup <b>małą</b> działkę i postaw na niej magazyn (300 t).',
    sel: () => ['[data-a=pMag]', '[data-a=plotBuy][data-sz="0"]', '[data-a=plotPick][data-sz="0"]', '[data-a=pbAuto]', '[data-tab=budowa]'], done: () => Object.values(S.L).some(L => (L.P || []).some(p => p.mg)) },
  { t: 'Garaż', d: 'Towar sprzedajesz, wysyłając pojazd do miejscowości. Podnieś małą działkę na poziom 2 i postaw garaż (dostawczaki).',
    sel: () => { const sp = (S.L[S.hl] && S.L[S.hl].P || []).find(p => p.sz === 0); return [...(sp ? [`[data-a=pGar][data-p="${sp.id}"]`, `[data-a=pLv][data-p="${sp.id}"]`] : []), '[data-a=pGar]', '[data-a=pLv]', '[data-tab=budowa]']; }, done: () => Object.values(S.L).some(L => (L.P || []).some(p => p.g)) },
  { t: 'Dostawczak', d: 'W zakładce Transport otwórz „Kup pojazd” i kup dostawczy (1,5 t).', sel: () => ['[data-a=veh]', 'details[data-k=gar] summary', '[data-tab=logistyka]'], done: () => S.veh.length > 0 },
  { t: 'Sprzedaż', d: 'Dotknij „Wyślij towar”. Skąd: Twój młyn. Towar: mąka. Dokąd: firma, która płaci najwięcej (zielona na mapie). W ostatnim kroku zobaczysz trasę, czas i zysk. Auto pojedzie po prawdziwych drogach. Częsta sprzedaż jednej firmie obniża jej cenę.',
    sel: () => ['[data-a=dpGo]', '[data-a=dpSel]', '[data-a=dpG]', '[data-a=dpNew][data-v=send]', '[data-tab=logistyka]'], done: () => S.tut.sold || S.tut.sent },
  { t: 'Trasy i zakupy', d: 'W ostatnim kroku kursu zaznacz „Powtarzaj w kółko”, a pojazd sam będzie woził towar i wracał — także gdy gra jest zamknięta. Surowce kupujesz przyciskiem „Zakupy”: pojazd pojedzie do firmy i przywiezie towar do Twojego składu.', next: true, sel: () => ['[data-tab=logistyka]'] },
  { t: 'Działki, miasta i wsie', d: 'Mała działka — garaż. Średnia — farmy, hodowla, kopalnie, lekkie przetwórstwo. Duża — fabryki i huty. Wieś: tanie działki, dużo dużych, farmy i kopalnie +25%. Miasto: drogie działki, mało dużych, fabryki +15% i sprzedaż +5%.', next: true, sel: () => ['[data-tab=budowa]'] },
  { t: 'Ciężarówki i TIR-y', d: 'Garaż na średniej działce mieści ciężarówki (12 t), na dużej TIR-y (25 t). Każda miejscowość ma własny magazyn — zboże ze wsi możesz wozić do młyna w mieście.', next: true, sel: () => ['[data-tab=logistyka]'] },
  { t: 'Porty i statki', d: 'Między kontynentami (i na wyspy, np. Tokio) wozisz towar statkami. Port możesz postawić tylko w miastach nad morzem.', next: true, sel: () => ['[data-tab=logistyka]'] },
  { t: 'Ranking i sezony', d: 'Sezon trwa 30 dni gry, ranking liczy wartość firmy. Za miejsce dostajesz punkty prestiżu na stałe ulepszenia.', next: true, sel: () => ['[data-tab=ranking]'] },
  { t: 'Gotowe!', d: () => S.tut.rew ? 'Samouczek ukończony. Powodzenia!' : `Nagroda za ukończenie samouczka: ${mH(500000)}. Powodzenia!`, next: true, btn: 'Zakończ', fin: true },
];
function renderTut() {
  document.querySelectorAll('.tut-hl').forEach(e => e.classList.remove('tut-hl'));
  const box = $('tut'), tu = S.tut;
  while (tu.step < TUT.length && TUT[tu.step].done && TUT[tu.step].done()) tu.step++;
  if (!S.setup || tu.step >= TUT.length) { box.hidden = true; document.body.classList.remove('tuton'); return; }
  const st = TUT[tu.step], d = typeof st.d === 'function' ? st.d() : st.d;
  box.hidden = false; document.body.classList.add('tuton');
  box.innerHTML = `<div class="row"><span class="mut small grow">Samouczek · ${tu.step + 1}/${TUT.length}</span><button class="lnk" data-a="tutSkip">Pomiń</button></div>
    <div class="tut-t">${st.t}</div><div class="tut-d">${d}</div>
    ${st.next ? `<div class="btns"><button class="btn p" data-a="tutNext">${st.btn || 'Dalej'}</button></div>` : ''}`;
  if (st.sel) for (const q of st.sel()) {
    const el = document.querySelector(q);
    if (!el) continue;
    el.classList.add('tut-hl');
    const key = tu.step + q;
    if (ui.tutScroll !== key) {
      ui.tutScroll = key;
      const r = el.getBoundingClientRect();
      if (!el.closest('nav') && (r.top < 80 || r.bottom > innerHeight - 260)) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
    break;
  }
}

// ================== KREATOR KONTA ==================
const wz = { step: 0, ceo: '', name: '', hq: 'eu', hl: '', cc: '', rg: null, lvl: 'ctry', q: '', color: COLORS[0], diff: 1, tut: true };
function wzList() { // listy kreatora: państwa / regiony / miejscowości
  const q = norm((wz.q || '').trim()), byc = BYC[wz.hq];
  if (wz.lvl === 'ctry') {
    const m = {}; for (const l of byc) if (l.cc) m[l.cc] = (m[l.cc] || 0) + 1;
    const list = Object.keys(m).filter(cc => !q || norm(cName(cc)).includes(q)).sort((a, b) => m[b] - m[a]);
    return list.map(cc => `<button class="wz-opt" data-a="wzCc" data-v="${cc}"><b>${flag(cc)} ${cName(cc)} <span class="mut small" style="font-weight:400">· ${m[cc].toLocaleString('pl-PL')} miejsc.</span></b>
      <span>Bonusy: ${bonList(cRes(cc))} · podatek ${Math.round(TIERS[tierOf(cc)].tax * 100)}%${EU.has(cc) ? ' · UE' : ''}</span></button>`).join('') || '<div class="mut">Brak wyników.</div>';
  }
  if (wz.lvl === 'reg') {
    const m = new Map(); for (const l of byc) if (l.cc === wz.cc && l.rg >= 0) m.set(l.rg, (m.get(l.rg) || 0) + 1);
    return [...m.keys()].sort((a, b) => REG[a][0].localeCompare(REG[b][0], 'pl')).map(r => `<button class="wz-opt" data-a="wzRg" data-v="${r}"><b>${esc(REG[r][0])} <span class="mut small" style="font-weight:400">· ${m.get(r)} miejsc.</span></b>
      <span>Bonus regionu: ${bonList(rRes(r))}</span></button>`).join('');
  }
  const list = [];
  for (const l of byc) { if (l.cc !== wz.cc || (wz.rg != null && wz.rg >= 0 && l.rg !== wz.rg)) continue; if (q && !(l.nn || (l.nn = norm(l.n))).includes(q)) continue; list.push(l); if (list.length >= 80) break; }
  return list.map(l => `<button class="wz-opt ${wz.hl === l.id ? 'on' : ''}" data-a="wzSet" data-k="hl" data-v="${l.id}"><b>${esc(l.n)} <span class="ltag ${l.t}">${TYPE[l.t].n}</span>${l.port ? ' <span class="ltag p">Port</span>' : ''}</b>
    <span>${l.pop ? popTxt(l.pop) + ' mieszk. · ' : ''}${TYPE[l.t].d}</span></button>`).join('') + (list.length >= 80 ? '<div class="mut small">Pokazano 80 największych — wpisz nazwę, żeby znaleźć mniejsze.</div>' : '') || '<div class="mut">Brak wyników.</div>';
}
const bonTxt = c => Object.entries(c.r).filter(([, v]) => v >= 1.2).sort((a, b) => b[1] - a[1]).map(([g, v]) => `${G[g].n} ×${String(v).replace('.', ',')}`).join(' · ') || 'zrównoważony';
function renderWiz() {
  const el = $('wiz');
  if (S.setup) { el.hidden = true; return; }
  el.hidden = false;
  const dots = [0, 1, 2, 3].map(i => `<i class="${i <= wz.step ? 'on' : ''}"></i>`).join('');
  let b = '';
  if (wz.step === 0) {
    b = `<div class="wz-logo au-logo">${LOGO}</div>
      <h1>XyxWord</h1><p class="mut">Zbuduj imperium gospodarcze: od farmy na wsi do fabryk komputerów i samochodów w wielkich miastach. Rywalizuj z konkurencją w sezonowym rankingu.</p>
      <label class="f" for="wzCeo">Imię prezesa</label><input id="wzCeo" data-wz="ceo" maxlength="20" placeholder="np. Mati" value="${esc(wz.ceo)}">
      <label class="f" for="wzName">Nazwa firmy</label><input id="wzName" data-wz="name" maxlength="24" placeholder="np. Mati Holding" value="${esc(wz.name)}">
      <div id="wzErr" class="warn"></div>`;
  } else if (wz.step === 1) {
    const cc = wz.cc, rg = wz.rg, l = LOC[wz.hl];
    const crumbs = [[CN[wz.hq].n, 'ctry']];
    if (cc) crumbs.push([`${flag(cc)} ${cName(cc)}`, 'reg']);
    if (cc && rg != null && rg >= 0) crumbs.push([REG[rg][0], 'loc']);
    const title = { ctry: 'Wybierz państwo', reg: 'Wybierz województwo / region', loc: 'Wybierz miasto lub wieś' }[wz.lvl];
    b = `<h1>Siedziba firmy</h1><p class="mut">Kontynent → państwo → region → miejscowość. Inne miejsca otworzysz później.</p>
      <div class="chips">${CONT.map(c => `<button class="${wz.hq === c.id ? 'on' : ''}" data-a="wzSet" data-k="hq" data-v="${c.id}">${c.n}</button>`).join('')}</div>
      <div class="crumbs">${crumbs.map(([n, lv], i) => `${i ? '<span>›</span>' : ''}<button class="${wz.lvl === lv ? 'on' : ''}" data-a="wzLvl" data-v="${lv}">${esc(n)}</button>`).join('')}</div>
      ${l ? `<div class="wz-pick"><span class="mut small">Wybrano:</span> <b>${flag(l.cc)} ${esc(l.n)}</b> <span class="ltag ${l.t}">${TYPE[l.t].n}</span>${l.port ? ' <span class="ltag p">Port</span>' : ''}</div>` : ''}
      <h2>${title}</h2>
      ${wz.lvl !== 'reg' ? `<input type="search" data-wzq="1" placeholder="${wz.lvl === 'ctry' ? 'Szukaj państwa…' : 'Szukaj miejscowości…'}" value="${esc(wz.q || '')}" autocomplete="off" style="margin-bottom:8px">` : ''}
      <div id="wzList">${wzList()}</div>`;
  } else if (wz.step === 2) {
    b = `<h1>Styl i trudność</h1><label class="f">Kolor firmy</label><div class="sw">${COLORS.map(c => `<button class="${wz.color === c ? 'on' : ''}" style="background:${c}" data-a="wzSet" data-k="color" data-v="${c}" aria-label="Kolor ${c}"></button>`).join('')}</div>
      <label class="f">Poziom trudności</label>
      ${DIFF.map((d, i) => `<button class="wz-opt ${wz.diff === i ? 'on' : ''}" data-a="wzSet" data-k="diff" data-v="${i}"><b>${d.n}</b><span>${d.d}</span></button>`).join('')}`;
  } else {
    b = `<h1>Gotowe do startu</h1>
      <div class="card"><div class="row"><span class="dot" style="background:${wz.color}"></span><div class="grow"><b>${esc(wz.name)}</b><div class="mut small">Prezes: ${esc(wz.ceo)}</div></div></div>
      <table style="margin-top:8px"><tr><td>Siedziba</td><td class="n">${LOC[wz.hl].n} (${TYPE[LOC[wz.hl].t].n.toLowerCase()})</td></tr><tr><td>Kontynent</td><td class="n">${CN[wz.hq].n}</td></tr><tr><td>Trudność</td><td class="n">${DIFF[wz.diff].n}</td></tr><tr><td>Gotówka</td><td class="n">${fmtC(DIFF[wz.diff].cash * (FX0[curOfCC(LOC[wz.hl].cc)] || 1), curOfCC(LOC[wz.hl].cc))}</td></tr></table></div>
      <button class="toggle ${wz.tut ? 'on' : ''}" data-a="wzSet" data-k="tut" data-v="${wz.tut ? 0 : 1}" style="width:100%;min-height:44px">Samouczek: ${wz.tut ? 'włączony' : 'wyłączony'}</button>`;
  }
  const anim = ui.wzLast !== wz.step; ui.wzLast = wz.step;
  el.innerHTML = `<div class="wz-in ${anim ? 'step' : ''}"><div class="wz-dots">${dots}</div>${b}
    <div class="btns wz-nav">${wz.step ? '<button class="btn" data-a="wzBack">Wstecz</button>' : ''}<button class="btn p grow" data-a="wzNext">${wz.step === 3 ? 'Rozpocznij grę' : 'Dalej'}</button></div></div>`;
}
document.addEventListener('input', e => {
  const t = e.target, k = t.dataset.wz; if (k) wz[k] = t.value;
  if (t.dataset.fb && ui.fb) { ui.fb.txt = t.value; const c = $('fbCnt'), b = document.querySelector('[data-a=fbSend]'); if (c) c.textContent = t.value.length; if (b) b.disabled = ui.fb.busy || ui.fb.load || t.value.trim().length < 5; }
  if (t.dataset.rq) { ui.rq = t.value; clearTimeout(ui.rqT); ui.rqT = setTimeout(openRecipes, 250); }
  if (t.dataset.exa && ui.ex) { ui.ex.amt = t.value; const o = $('exOut'); if (o) o.innerHTML = exPreview(); }
  if (t.dataset.wzq) { wz.q = t.value; const r = $('wzList'); if (r) r.innerHTML = wzList(); }
  if (t.dataset.pq) { ui.pq = t.value; const r = $('pqRes'); if (r) r.innerHTML = pqRes(); }
  if (t.dataset.q) { ui.locQ = t.value; const r = $('locRes'); if (r) r.innerHTML = locRes(ui.bc, ui.bl); }
  if (t.dataset.np && ui.np) ui.np[t.dataset.np] = t.value;
  if (t.dataset.in === 'loanAmt') { const v = +t.value, cc = myCCs(S).includes(ui.lcc) ? ui.lcc : LOC[S.hl].cc, k = LOAN[ui.lk] ? ui.lk : 'rat', lid = ccLid(S, cc) || S.hl, r = loanR(S, k, cc);
    ui.la = v; t.style.setProperty('--p', (+t.max ? v / +t.max * 100 : 0) + '%'); const a = $('loanV'), b = $('loanTot'), c = $('loanRata');
    if (a) a.textContent = mL(v, lid); if (b) b.textContent = mL(v * (1 + r), lid); if (c) c.textContent = mL(k === 'obr' ? v * (1 + r) : v * (1 + r) / LOAN[k].days, lid); }
  if (t.dataset.in === 'rtW') { const v = +t.value, e = $('rtWv' + t.dataset.k + t.dataset.id); if (e) { const g = t.dataset.g; e.textContent = g && SZT(g) ? uq(qI(g, v / G[g].w), g) : qty(v) + ' t'; } t.style.setProperty('--p', v / +t.max * 100 + '%'); }
  if (t.dataset.in === 'lpA') { const l = (S.loans || []).find(x => x.id == t.dataset.id); if (l) { const v = +t.value; ui.lpv = v; t.style.setProperty('--p', (+t.max ? v / +t.max * 100 : 0) + '%');
    const a = $('lpV'), b = $('lpInfo'), g = document.querySelector(`[data-a=lpGo][data-id="${l.id}"]`); if (a) a.textContent = mL(v, l.lid); if (b) b.textContent = lpInfo(l, v); if (g) g.disabled = v < 1; } }
  if (t.id === 'accMail') ui.accMailV = t.value;
  if (t.id === 'lgRem') ui.lgRem = t.checked;
  if (t.dataset.kpq !== undefined) { ui.kpQ = t.value; const r = $('kpRes'), n = $('kpCnt'); if (r) { const it = kpList(); r.innerHTML = it.map(kpRow).join('') || '<div class="bzEmpty"><b>Nikt nie pasuje</b></div>'; if (n) n.textContent = kpCntTxt(it.length); } const ub = document.querySelector('[data-url]'); if (ub && document.activeElement !== ub) ub.value = brUrl(); }
  if (t.dataset.pq !== undefined) { ui.prQ = t.value; { const ub = document.querySelector('[data-url]'); if (ub && document.activeElement !== ub) ub.value = brUrl(); } const r = $('prRes'), n = $('prCnt'); if (r) { const it = prList(); r.innerHTML = it.slice(0, 40).map(prRow).join('') || '<div class="bzEmpty"><b>Nikt nie pasuje</b></div>'; if (n) n.textContent = prCntTxt(it.length); } }
  if (t.dataset.kq !== undefined) { ui.ktQ = t.value; { const ub = document.querySelector('[data-url]'); if (ub && document.activeElement !== ub) ub.value = brUrl(); } const r = $('ktRes'), n = $('ktCnt'); if (r) { const it = ktList(); r.innerHTML = it.slice(0, 40).map(ktRow).join('') || '<div class="bzEmpty"><b>Nic nie pasuje</b></div>'; if (n) n.textContent = ktCntTxt(it.length); } }
  if (t.dataset.bq !== undefined) { ui.bzQ = t.value; { const ub = document.querySelector('[data-url]'); if (ub && document.activeElement !== ub) ub.value = brUrl(); } const r = $('bzRes'), n = $('bzCnt'); if (r) { const it = bzList(); r.innerHTML = bzGrid(it); if (n) n.textContent = bzCntTxt(it.length); } }
  if (t.dataset.bzn && ui.bzN) ui.bzN[t.dataset.bzn] = t.value;
  if (t.dataset.in === 'xkN' && ui.xkN && (t.dataset.k === 'q' || t.dataset.k === 'pv')) { ui.xkN[t.dataset.k] = t.value; const e = $('xkSum'), b = document.querySelector('[data-a=xkPost]'); if (e) e.innerHTML = xkNSum(); if (b) { const o = xkNO(ui.xkN); b.disabled = !(o.p > 0 && o.q >= qMin(ui.xkN.g)); } }
  if (t.dataset.in === 'xf' && ui.xf && (t.dataset.k === 'p' || t.dataset.k === 'q')) { ui.xf[t.dataset.k === 'p' ? 'pv' : 'q'] = t.value; const [x, b] = xcCur(), e = $('xfEst'); if (e && b) e.innerHTML = xfEst(x, b, xfO(x)); }
  if (t.dataset.in === 'imQ' && ui.im) { ui.im.q = qI(ui.im.g, Math.max(0, +t.value || 0)); const e = $('imSum'); if (e) e.innerHTML = imSum(); }
  if (t.dataset.in === 'dpIqX' && ui.dp) { ui.dp.iqX = Math.max(0, +t.value || 0); const P = dpPlan(), h = $('iqHint'), st = P && stById(S.L[P.drop.lid], P.drop.id); if (P && h && st) h.innerHTML = iqHint(ui.dp, P, st.cap / G[P.g].w, st.inv[P.g] || 0); }
  if (t.dataset.in === 'dpQ' && ui.dp && G[ui.dp.g]) { const q = fl(+t.value), o = $('dpQv'); t.style.setProperty('--p', (+t.max ? q / +t.max * 100 : 0) + '%'); if (o) o.textContent = uq(q, ui.dp.g); }
});

// ================== RENDER ==================
function spark(h) {
  const mn = Math.min(...h), mx = Math.max(...h), rg = mx - mn || 1;
  const pts = h.map((v, i) => `${(i / (h.length - 1)) * 62 + 1},${19 - ((v - mn) / rg) * 18}`).join(' ');
  const up = h[h.length - 1] >= h[0];
  return `<svg class="spark" viewBox="0 0 64 20"><polyline fill="none" stroke="${up ? 'var(--ok)' : 'var(--bad)'}" stroke-width="1.5" points="${pts}"/></svg>`;
}
function chg(g) { const h = S.m[g].h, a = h[0], b = price(g); return (b - a) / a * 100; }
function flowTxt(d, k, lid) {
  const o = Object.entries(d.out).map(([g, v]) => `<em>${qty(v * k * (lid ? locF(S, lid, d, g) : 1))}</em> ${G[g].u} ${G[g].n}`).join(', ');
  if (!d.in) return `→ ${o} /h`;
  return Object.entries(d.in).map(([g, v]) => `${qty(v * k)} ${G[g].u} ${G[g].n}`).join(' + ') + ` → ${o} /h`;
}
const tag = l => `<span class="ltag ${l.t}">${TYPE[l.t].n}</span>`;
function contChips(sel) {
  return `<div class="chips">${CONT.map(c => `<button class="${c.id === sel ? 'on' : ''} ${S.c[c.id] ? 'own' : ''}" data-a="bc" data-c="${c.id}">${c.n}</button>`).join('')}</div>`;
}
function locChips(list, sel, act) {
  return `<div class="chips">${list.map(l => { const L = S.L[l.id];
    return `<button class="${l.id === sel ? 'on' : ''} ${L && (L.bld.length || L.gar || (L.P && L.P.length)) ? 'own' : ''}" data-a="${act}" data-l="${l.id}">${l.n}<small>${flag(l.cc)} ${l.t === 'w' ? 'wieś' : 'miasto'}</small></button>`; }).join('')}</div>`;
}
const bldCount = () => Object.values(S.L).reduce((a, L) => a + L.bld.length, 0);

function offList() { // licencje i biura w państwach
  const ccs = Object.keys(S.lic || {}); if (!ccs.length) return '';
  const hc = homeCC(), rows = ccs.sort((a, b) => (b === hc) - (a === hc) || cName(a).localeCompare(cName(b), 'pl')).map(cc => { const o = offOf(cc);
    return `<div class="fr wg" ${o ? `data-a="bGo" data-l="${o.lid}"` : ''} role="button"><span class="grow">${flag(cc)} ${esc(cName(cc))}<small>${o ? (o.hq ? `🏠 siedziba: ${esc(LOC[o.lid].n)}` : `🏢 biuro: ${esc(LOC[o.lid].n)}`) : '<span class="neg">brak biura — nie kupisz działki (otwórz w dowolnej miejscowości)</span>'}</small></span>${o && !o.hq ? `<b class="neg">−${mL(offRent(o.lid), o.lid)}/dobę</b>` : ''}</div>`; }).join('');
  return `<h3 style="margin:16px 0 8px">Licencje i biura</h3><div class="card fin">${rows}<div class="mut small" style="margin-top:6px">Działkę w innym państwie kupisz, gdy masz tam licencję i biuro.</div></div>`;
}
function finWages() { // płace teraz (bieżące stawki, nie średnia): kierowcy, etat w zakładach, agencja
  const ds = S.drv || [], bs = allB(S); if (!ds.length && !bs.length) return '';
  const dH = ds.reduce((a, d) => a + dayCost(d.w, d.sh), 0) / 24, wN = bs.reduce((a, x) => a + x.b.wk, 0), wH = bs.reduce((a, x) => a + wkHourCost(x.b), 0);
  const aN = bs.reduce((a, x) => a + (x.b.waU || 0), 0), aM = bs.reduce((a, x) => a + (x.b.wa || 0), 0), aH = bs.reduce((a, x) => a + agHourCost(x.b, x.b.waU || 0), 0), tot = dH + wH + aH, fmt = v => Math.round(v).toLocaleString('pl-PL');
  const top = bs.map(x => ({ ...x, c: wkHourCost(x.b) + agHourCost(x.b, x.b.waU || 0) })).filter(x => x.c > 0).sort((a, b) => b.c - a.c).slice(0, 6);
  // stawki na osobę: każdy pracuje jedną 8-godzinną zmianę na dobę (3 zmiany), więc w danej godzinie płacisz za ~1/3 załogi
  const wW = wN ? bs.reduce((a, x) => a + x.b.wk * x.b.ww, 0) / wN : 0, aW = aN ? bs.reduce((a, x) => a + (x.b.waU || 0) * agRate(x.b), 0) / aN : 0;
  const dW = ds.length ? ds.reduce((a, d) => a + d.w, 0) / ds.length : 0, hNow = clockH(S), dOn = ds.filter(d => onSh(d, hNow)).length;
  const row = (ic, n, sub, v, a, attrs) => `<div class="fr wg" ${attrs || ''}><span class="grow">${ic} ${n}<small>${sub}</small></span><b class="neg">−${mH(v)}</b></div>`;
  return `<h3 style="margin:16px 0 8px">Płace teraz <span class="mut small" style="font-weight:500">na godzinę, według obecnych stawek</span></h3><div class="card fin">
    ${ds.length ? row('👤', 'Kierowcy', `${ds.length} ${pl(ds.length, 'osoba', 'osoby', 'osób')} · na zmianie teraz ${dOn} · śr. ${mH(dW)}/h na osobę`, dH, 0, 'data-a="toKadry" role="button"') : ''}
    ${bs.length ? row('🏭', 'Pracownicy zakładów — etat', `${fmt(wN)} ${pl(Math.round(wN), 'osoba', 'osoby', 'osób')} na 3 zmiany · na zmianie ~${fmt(wN / 3)} · śr. ${mH(wW)}/h na osobę`, wH, 0, 'data-a="toKadry" data-v="zak" role="button"') : ''}
    ${aM ? row('🏢', 'Agencja pracy', `potrzebni ${fmt(aN)} z ${fmt(aM)} · na zmianie ~${fmt(aN / 3)} · ${mH(aW)}/h na osobę, tylko przy zapotrzebowaniu`, aH, 0, 'data-a="toKadry" data-v="zak" role="button"') : ''}
    <div class="fr tot"><span class="grow">Razem płace</span><b class="neg">−${mH(tot)}/h</b></div><div class="mut small" style="margin-top:2px">≈ ${mH(tot * 24)} na dobę. Każdy pracuje jedną zmianę 8 h na dobę (nocka +25%), więc w danej godzinie płacisz za ok. 1/3 ludzi — np. etat: ${mH(wW)}/h × 8 h ≈ ${mH(wW * 8 * (1 + NIGHT_K / 3))} na osobę dziennie.</div>
    ${top.length ? `<div class="mut small" style="margin:10px 0 4px">Najdroższe załogi:</div>${top.map(x => `<div class="fr wg" data-a="wkOpen" data-l="${x.lid}" data-id="${x.b.id}" role="button"><span class="grow">${B[x.b.t].n} <span class="mut">poz. ${x.b.l}</span><small>${esc(LOC[x.lid].n)} · 👷 ${fmt(x.b.wk)}${x.b.wa ? ` + 🏢 ${fmt(x.b.waU || 0)}/${fmt(x.b.wa)}` : ''} · ${mIc(x.b.wm)} ${Math.round(x.b.wm)}%</small></span><b class="neg">−${mH(x.c)}/h</b></div>`).join('')}` : ''}</div>`;
}
function vFinanse() { // skąd zyski i straty: średnio na godzinę z ostatnich 24 h gry
  const F = finSum(S); if (!F.H) return `<h2>Finanse</h2><div class="card mut small">Zestawienie pojawi się za chwilę, gdy ruszy zegar gry.</div>`;
  const hasW = { plac: (S.drv || []).length > 0, placz: allB(S).some(x => x.b.wk > 0), placa: allB(S).some(x => x.b.wa > 0) }; // płace pokazuj zawsze, gdy ktoś pracuje
  const rows = Object.entries(FIN).map(([k, n]) => [k, n, F.r[k] || 0]).filter(x => Math.abs(x[2]) >= .5 || hasW[x[0]]).sort((a, b) => b[2] - a[2]), mx = Math.max(1, ...rows.map(x => Math.abs(x[2])));
  let h = `<h2>Finanse <span class="mut small" style="font-family:Barlow;font-weight:500">średnio na godzinę, ${F.H < 1 ? `ostatnie ${Math.max(1, Math.round(F.H * 60))} min gry` : `ostatnie ${Math.round(F.H)} h gry`}</span></h2><div class="card fin">`;
  h += rows.map(([k, n, v]) => `<div class="fr"><span class="grow">${n}</span><span class="fb"><i class="${v >= 0 ? 'p' : 'n'}" style="width:${Math.abs(v) / mx * 100}%"></i></span><b class="${v >= 0 ? 'pos' : 'neg'}">${v >= 0 ? '+' : ''}${mH(v)}</b></div>`).join('') || '<div class="mut small">Brak ruchu.</div>';
  h += `<div class="fr tot"><span class="grow">Wynik operacyjny</span><b class="${F.op >= 0 ? 'pos' : 'neg'}">${F.op >= 0 ? '+' : ''}${mH(F.op)}/h</b></div><div class="mut small" style="margin-top:4px">Bez inwestycji (zakup działek, budowa, pojazdy).</div></div>`;
  h += finWages(); h += offList();
  // towar, który zalega w składach (produkcja + zakupy większe niż zużycie + sprzedaż)
  const lag = Object.entries(F.q).map(([g, a]) => [g, a[0] + a[3], a[1] + a[2]]).filter(([g, inp, out]) => inp > 1e-6 && inp - out > inp * .1).sort((a, b) => (b[1] - b[2]) * G[b[0]].p - (a[1] - a[2]) * G[a[0]].p);
  const fixed = -((F.r.dz || 0) + (F.r.gar || 0) + (F.r.port || 0) + (F.r.poj || 0) + (F.r.zakl || 0));
  const tips = [];
  if (lag.length) tips.push(`Towar zalega w składach: ${lag.slice(0, 3).map(([g, i, o]) => `${G[g].n.toLowerCase()} — produkujesz ${uq(i, g)}/h, a sprzedajesz i zużywasz ${uq(o, g)}/h`).join('; ')}. Wyślij więcej pojazdów albo ulepsz ich ładowność; „Pod zbyt” w Budowie zatrzyma zakład, gdy skład się zapełni.`);
  const pr = -(F.r.prod || 0);
  if (pr > 20 && (F.r.sprz || 0) < pr * .3) tips.unshift(`Prawie nic nie sprzedajesz (${mH(F.r.sprz || 0)}/h), a produkcja kosztuje ${mH(pr)}/h. Wyślij towar: Transport → Wyślij towar, albo ustaw trasę „Powtarzaj w kółko”. Każdy towar kupi Skup hurtowy w każdej miejscowości (taniej, ale dużo).`);
  if (fixed > (F.r.sprz || 0) * .5 && fixed > 50) tips.push(`Koszty stałe (${mH(fixed)}/h) to ponad połowa sprzedaży. Najwięcej kosztuje: ${[['dz', 'działki i magazyny'], ['gar', 'garaże'], ['port', 'porty'], ['poj', 'pojazdy'], ['zakl', 'zakłady']].sort((a, b) => (F.r[a[0]] || 0) - (F.r[b[0]] || 0))[0][1]}.`);
  if (tips.length && F.H >= 1) h += `<div class="card hint">${tips.map(t => `<div class="small" style="margin:2px 0">${t}</div>`).join('')}</div>`;
  return h;
}
function vFirma() {
  const sub = ['firma', 'bank', 'dot', 'kadry'].includes(ui.fsub) ? ui.fsub : 'firma', loans = (S.loans || []).length, miss = (S.loans || []).some(l => l.miss), sad = (S.drv || []).some(d => d.m < 30) || S.veh.some(u => !drvsOf(S, u).length);
  const seg = `<div class="seg3 q4">${[['firma', 'Przegląd'], ['bank', `Bank${loans ? ` (${loans})` : ''}${miss ? ' ⚠️' : ''}`], ['dot', 'Dotacje'], ['kadry', `Kadry${sad ? ' ⚠️' : ''}`]].map(([k, n]) => `<button class="${k === sub ? 'on' : ''}" data-a="fsub" data-v="${k}">${n}</button>`).join('')}</div>`;
  return seg + (sub === 'bank' ? vBank() : sub === 'dot' ? vDot() : sub === 'kadry' ? vKadry() : vFirmaMain());
}
function vFirmaMain() {
  const r = ranking(), pos = r.findIndex(x => x.me) + 1;
  const day = Math.floor((S.hour % SEASON_H) / 24) + 1;
  let h = '';
  if (!bldCount() && S.tut.step >= TUT.length) h += `<div class="card hint"><b>Jak zacząć</b><div class="mut" style="margin-top:4px">W <b>Budowa</b> postaw Farmę i Młyn w swojej siedzibie, potem Piekarnię. Na wsiach farmy i kopalnie dają więcej, w miastach fabryki. Towar między miejscowościami wożą ciężarówki, między kontynentami statki.</div><div class="btns"><button class="btn p" data-a="tab" data-t="budowa">Do budowy</button></div></div>`;
  if (!lmapOn()) h += mapSvg();
  h += `<div class="kpis">
    <div class="kpi"><span>Wartość firmy</span><b>${mH(worth())}</b></div>
    <div class="kpi"><span>Wynik operacyjny /h</span><b class="${S.inc >= 0 ? 'pos' : 'neg'}">${mH(S.inc)}</b></div>
    <div class="kpi"><span>Koszty utrzymania /h</span><b>${mH(S.upk)}</b></div>
    <div class="kpi"><span>Sezon ${S.season} · dzień ${day}/30</span><b>Miejsce ${pos} / ${r.length}</b></div>
  </div>`;
  h += vFinanse();
  h += `<h2>Wiadomości</h2><div class="card">${S.news.slice(0, 10).map(n => `<div class="news"><span>D${Math.floor(n.h / 24) + 1}</span>${esc(n.t)}</div>`).join('')}</div>`;
  return h;
}
const MAPS = window.XYX_MAPS;
const BYC = {}; // miejscowości kontynentu posortowane wg ludności (kolejność rysowania)
function initPts() {
  for (const cid of Object.keys(CN)) {
    const pr = projOf(cid), pts = MAPS[cid].pts = MAPS[cid].pts || {};
    BYC[cid] = LOCS.filter(l => l.c === cid).sort((a, b) => b.pop - a.pop);
    for (const l of BYC[cid]) { const p = pr([l.lo, l.la]); l.x = p[0]; l.y = p[1]; pts[l.id] = p; if (l.cc) CTRY_N[l.cc] = (CTRY_N[l.cc] || 0) + 1; }
  }
}
// podkład mapy: morze, siatka, cień lądu, ląd, granice
function mapBase(m, id) {
  return `<defs><radialGradient id="sea${id}" cx="50%" cy="35%" r="80%"><stop offset="0" stop-color="#173047"/><stop offset="1" stop-color="#0b131b"/></radialGradient>
    <linearGradient id="land${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2f4150"/><stop offset="1" stop-color="#23323e"/></linearGradient></defs>
    <rect x="${-m.w}" y="${-m.h}" width="${m.w * 3}" height="${m.h * 3}" fill="url(#sea${id})"/>
    <path d="${m.grat}" fill="none" stroke="#1c3448" stroke-width="1" vector-effect="non-scaling-stroke"/>
    <path d="${m.land}" fill="#060b10" opacity=".55" transform="translate(3 5)"/>
    <path d="${m.land}" fill="url(#land${id})" stroke="#4d6577" stroke-width=".8" vector-effect="non-scaling-stroke"/>
    ${m.borders ? `<path d="${m.borders}" fill="none" stroke="#5b7487" stroke-width=".6" stroke-dasharray="2 2" opacity=".7" vector-effect="non-scaling-stroke"/>` : ''}`;
}
function mapSvg() {
  const m = MAPS.world, P = cid => m.pts[cid];
  let lines = '', dots = '';
  for (const sh of S.ships) {
    if (sh.st !== 'sail') continue;
    const a = LOC[sh.from].c, b = LOC[sh.to].c; if (a === b) continue;
    const [x1, y1] = P(a), [x2, y2] = P(b), cx = (x1 + x2) / 2, cy = Math.min(y1, y2) - Math.abs(x2 - x1) * .18 - 20;
    const t = clamp(1 - (sh.eta - S.hour) / sh.dur, 0, 1), bx = (1 - t) ** 2 * x1 + 2 * (1 - t) * t * cx + t * t * x2, by = (1 - t) ** 2 * y1 + 2 * (1 - t) * t * cy + t * t * y2;
    lines += `<path d="M${x1} ${y1}Q${cx} ${cy} ${x2} ${y2}" fill="none" stroke="#4aa3ff" stroke-width="1.5" stroke-dasharray="5 4" opacity=".8" vector-effect="non-scaling-stroke"/><circle cx="${bx}" cy="${by}" r="7" fill="#4aa3ff" stroke="#0b131b" stroke-width="2"/>`;
  }
  for (const c of CONT) {
    const [x, y] = P(c.id), own = !!S.c[c.id];
    const ls = Object.keys(S.L).filter(l => LOC[l].c === c.id);
    const n = ls.reduce((a, l) => a + S.L[l].bld.length, 0), port = ls.some(l => S.L[l].port);
    dots += `<g data-a="goBuild" data-c="${c.id}" style="cursor:pointer">
      ${own ? `<circle cx="${x}" cy="${y}" r="30" fill="${S.color}" opacity=".18"/>` : ''}
      <circle cx="${x}" cy="${y}" r="${own ? 17 + Math.min(n, 10) : 11}" fill="${own ? S.color : '#3a4654'}" stroke="${own ? '#fff' : '#6b7787'}" stroke-width="2.5"/>
      ${port ? `<rect x="${x + 14}" y="${y - 26}" width="12" height="12" rx="3" fill="#4aa3ff" stroke="#0b131b" stroke-width="2"/>` : ''}
      ${own ? `<text x="${x}" y="${y + 6}" text-anchor="middle" font-size="18" font-weight="800" fill="#1b1006" class="nh">${n}</text>` : ''}
      <text x="${x}" y="${y + (own ? 52 : 36)}" text-anchor="middle" font-size="24" font-weight="600" fill="${own ? '#eef0f3' : '#b4bcc6'}" class="lbl">${c.n}</text></g>`;
  }
  return `<div class="map"><svg viewBox="0 0 ${m.w} ${m.h}">${mapBase(m, 'w')}${lines}${dots}</svg></div>`;
}
// mapa kontynentu z miejscowościami i jadącymi pojazdami; zoom/przesuwanie: ui.z[cid]
const ZMAX = 60;
function zOf(cid) {
  if (ui.z[cid]) return ui.z[cid];
  ui.z[cid] = { k: 1, x: 0, y: 0 };
  const p = MAPS[cid] && MAPS[cid].pts[ui.bl];
  if (p && LOC[ui.bl] && LOC[ui.bl].c === cid) zoomAt(cid, cid === 'eu' ? 6 : 3, p[0], p[1]);
  return ui.z[cid];
}
function clampZ(cid) {
  const z = zOf(cid), m = MAPS[cid];
  z.k = clamp(z.k, 1, ZMAX); z.x = clamp(z.x, 0, m.w - m.w / z.k); z.y = clamp(z.y, 0, m.h - m.h / z.k);
}
function zoomAt(cid, k, ux, uy) { // ux,uy: punkt mapy, który ma zostać w miejscu (środek widoku)
  const z = zOf(cid), m = MAPS[cid];
  z.k = clamp(k, 1, ZMAX); z.x = ux - m.w / z.k / 2; z.y = uy - m.h / z.k / 2; clampZ(cid);
}
function locMap(cid, sel) {
  const m = MAPS[cid], z = zOf(cid), u = 1 / z.k, P = l => [l.x, l.y];
  const own = l => { const L = S.L[l.id]; return !!(L && (L.bld.length || L.gar || (L.P && L.P.length))); };
  let g = '';
  for (const v of S.veh) {
    if (v.st !== 'go' || LOC[v.to].c !== cid) continue;
    const [x1, y1] = P(LOC[v.from]), [x2, y2] = P(LOC[v.to]), p = clamp(1 - (v.eta - S.hour) / v.dur, 0, 1);
    g += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#f5c542" stroke-width="2" stroke-dasharray="5 4" vector-effect="non-scaling-stroke"/>
      <rect x="${x1 + (x2 - x1) * p - 11 * u}" y="${y1 + (y2 - y1) * p - 7 * u}" width="${22 * u}" height="${14 * u}" rx="${3 * u}" fill="#f5c542" stroke="#0b131b" stroke-width="1.5" vector-effect="non-scaling-stroke"/>`;
  }
  // co rysować: widok + margines (płynne przesuwanie), siatka przerzedzająca, najpierw ważne miejsca
  const vw = m.w / z.k, vh = m.h / z.k, x0 = z.x - vw * .5, x1 = z.x + vw * 1.5, y0 = z.y - vh * .5, y1 = z.y + vh * 1.5;
  const cell = 26 * u, taken = new Set(), ls = [];
  const take = l => { if (l.x < x0 || l.x > x1 || l.y < y0 || l.y > y1) return; const k = Math.floor(l.x / cell) + ',' + Math.floor(l.y / cell);
    if (taken.has(k)) return false; taken.add(k); ls.push(l); };
  const special = [LOC[sel], ...Object.keys(S.L).map(id => LOC[id]), ...LOCS.filter(l => l.u)].filter(l => l && l.c === cid);
  const seen = new Set();
  for (const l of special) if (!seen.has(l.id)) { seen.add(l.id); if (l.x >= x0 && l.x <= x1 && l.y >= y0 && l.y <= y1) { ls.push(l); taken.add(Math.floor(l.x / cell) + ',' + Math.floor(l.y / cell)); } }
  for (const l of BYC[cid]) { if (ls.length > 900) break; if (!seen.has(l.id)) take(l); }
  // etykiety (tylko w widoku), nachodzące się chowamy
  const fs = 28 * u, boxes = [], lab = {};
  const hit = b => boxes.some(o => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]);
  for (const l of ls) { const q = (l.t === 'm' ? 8 : 6) * u; boxes.push([l.x - q, l.y - q, l.x + q, l.y + q]); }
  let nl = 0;
  for (const l of ls) {
    if (nl > 140 || l.x < z.x || l.x > z.x + vw || l.y < z.y || l.y > z.y + vh) continue;
    const { x, y } = l, w = l.n.length * fs * .56, d = 16 * u;
    const opts = [[x, y + d + fs * .8, 'middle', x - w / 2, y + d, x + w / 2, y + d + fs], [x, y - d - fs * .2, 'middle', x - w / 2, y - d - fs, x + w / 2, y - d],
      [x + d, y + fs * .35, 'start', x + d, y - fs / 2, x + d + w, y + fs / 2], [x - d, y + fs * .35, 'end', x - d - w, y - fs / 2, x - d, y + fs / 2]];
    const o = opts.find(o => !hit(o.slice(3))) || (l.id === sel ? opts[0] : null);
    if (o) { boxes.push(o.slice(3)); lab[l.id] = o; nl++; }
  }
  for (const l of ls) {
    const { x, y } = l, L = S.L[l.id], mine = own(l), on = l.id === sel, lb = lab[l.id], r = ((l.t === 'm' ? 8 : 5.5) + (mine || on ? 3 : 0)) * u;
    const fill = mine ? S.color : (l.t === 'm' ? '#56677a' : '#4b6a4e');
    const shape = l.t === 'm' ? `<rect x="${x - r}" y="${y - r}" width="${2 * r}" height="${2 * r}" rx="${3 * u}"` : `<circle cx="${x}" cy="${y}" r="${r}"`;
    g += `<g data-a="bl" data-l="${l.id}" data-from-map="1"><circle cx="${x}" cy="${y}" r="${14 * u}" fill="transparent"/>
      ${on ? `<circle cx="${x}" cy="${y}" r="${19 * u}" fill="none" stroke="#e0823f" stroke-width="2.5" vector-effect="non-scaling-stroke"/>` : ''}
      ${shape} fill="${fill}" stroke="${mine ? '#fff' : '#0b131b'}" stroke-width="1.2" vector-effect="non-scaling-stroke"/>
      ${L && L.port ? `<rect x="${x + 7 * u}" y="${y - 17 * u}" width="${10 * u}" height="${10 * u}" rx="${2 * u}" fill="#4aa3ff" stroke="#0b131b" stroke-width="1" vector-effect="non-scaling-stroke"/>` : ''}
      ${lb ? `<text x="${lb[0]}" y="${lb[1]}" text-anchor="${lb[2]}" font-size="${fs}" font-weight="${on || mine ? 700 : 500}" fill="${on ? '#fff' : mine ? '#eef0f3' : '#b4bcc6'}" class="lbl" style="stroke-width:${7 * u}px">${l.n}</text>` : ''}</g>`;
  }
  return `<div class="map lmap${ui.place ? ' placing' : ''}" data-cid="${cid}" style="--ar:${m.w}/${m.h}"><svg viewBox="${z.x} ${z.y} ${vw} ${vh}" preserveAspectRatio="xMidYMid meet" class="${z.k > 1 ? 'zoomed' : ''}">${mapBase(m, cid)}${g}</svg>
    <div class="zbtn"><button data-a="zoom" data-z="1" aria-label="Przybliż">+</button><button data-a="zoom" data-z="-1" aria-label="Oddal">−</button>${z.k > 1 ? '<button data-a="zoom" data-z="0" aria-label="Cała mapa">⤢</button>' : ''}</div></div>`;
}
// gesty na mapie kontynentu: przeciąganie, szczypanie, kółko myszy
const gs = { pts: new Map(), moved: false, block: false };
function gsSvg(e) { return e.target.closest && e.target.closest('.lmap svg'); }
function upp(svg, cid) { const r = svg.getBoundingClientRect(), m = MAPS[cid], z = zOf(cid); return { r, k: Math.max(m.w / z.k / r.width, m.h / z.k / r.height) }; }
function applyVB(svg, cid) { const z = zOf(cid), m = MAPS[cid]; svg.setAttribute('viewBox', `${z.x} ${z.y} ${m.w / z.k} ${m.h / z.k}`); svg.classList.toggle('zoomed', z.k > 1); }
document.addEventListener('pointerdown', e => {
  const svg = gsSvg(e); if (!svg) return;
  gs.svg = svg; gs.cid = svg.parentNode.dataset.cid; gs.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (gs.pts.size === 1) { gs.moved = false; gs.travel = 0; }
  ui.gesture = true;
});
document.addEventListener('pointermove', e => {
  if (!gs.pts.has(e.pointerId)) return;
  const prevPts = [...gs.pts.values()].map(p => ({ ...p }));
  gs.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const cid = gs.cid, z = zOf(cid), m = MAPS[cid], { r, k } = upp(gs.svg, cid), cur = [...gs.pts.values()];
  if (cur.length === 1) {
    const dx = cur[0].x - prevPts[0].x, dy = cur[0].y - prevPts[0].y;
    gs.travel += Math.abs(dx) + Math.abs(dy);
    if (gs.travel > 8 && z.k > 1) { gs.moved = true; z.x -= dx * k; z.y -= dy * k; }
    else if (gs.travel > 8) gs.moved = true;
  } else if (cur.length === 2) {
    const d0 = Math.hypot(prevPts[0].x - prevPts[1].x, prevPts[0].y - prevPts[1].y), d1 = Math.hypot(cur[0].x - cur[1].x, cur[0].y - cur[1].y);
    const mx = (cur[0].x + cur[1].x) / 2 - r.left, my = (cur[0].y + cur[1].y) / 2 - r.top;
    const ux = z.x + mx * k, uy = z.y + my * k;
    z.k = clamp(z.k * (d1 / (d0 || d1)), 1, ZMAX);
    const k2 = Math.max(m.w / z.k / r.width, m.h / z.k / r.height);
    z.x = ux - mx * k2; z.y = uy - my * k2; gs.moved = true;
  }
  clampZ(cid); applyVB(gs.svg, cid);
});
function gsEnd(e) {
  if (!gs.pts.delete(e.pointerId) || gs.pts.size) return;
  ui.gesture = false;
  if (gs.moved) { gs.block = true; setTimeout(() => { gs.block = false; }, 60); render(true); }
}
document.addEventListener('pointerup', gsEnd);
document.addEventListener('pointercancel', gsEnd);
document.addEventListener('wheel', e => {
  const svg = gsSvg(e); if (!svg) return;
  e.preventDefault();
  const cid = svg.parentNode.dataset.cid, z = zOf(cid), { r, k } = upp(svg, cid);
  const ux = z.x + (e.clientX - r.left) * k, uy = z.y + (e.clientY - r.top) * k;
  z.k = clamp(z.k * (e.deltaY < 0 ? 1.25 : .8), 1, ZMAX);
  const m = MAPS[cid], k2 = Math.max(m.w / z.k / r.width, m.h / z.k / r.height);
  z.x = ux - (e.clientX - r.left) * k2; z.y = uy - (e.clientY - r.top) * k2; clampZ(cid);
  clearTimeout(gs.wt); applyVB(svg, cid); gs.wt = setTimeout(() => render(true), 150);
}, { passive: false });

function locRes(cid, sel) {
  const q = norm((ui.locQ || '').trim());
  let list;
  if (q) {
    const nn = l => l.nn || (l.nn = norm(l.n)), st = [], inc = [];
    for (const l of BYC[cid]) { const v = nn(l); if (v.startsWith(q)) { if (st.length < 16) st.push(l); } else if (inc.length < 16 && v.includes(q)) inc.push(l); }
    list = [...st, ...inc].slice(0, 16);
    if (!list.length) return '<div class="mut small" style="padding:4px 4px 10px">Brak wyników.</div>';
  } else {
    const ids = new Set([sel, ...Object.keys(S.L).filter(id => LOC[id].c === cid), ...LOCS.filter(l => l.c === cid && l.u).map(l => l.id),
      ...LOCS.filter(l => l.c === cid && l.f).map(l => l.id)]);
    list = [...ids].map(id => LOC[id]);
  }
  return locChips(list, sel, 'bl');
}
// rzuty map w przeglądarce (do zakładania własnych miejscowości)
const PROJ = {};
function projOf(cid) {
  if (PROJ[cid]) return PROJ[cid];
  const m = MAPS[cid], g = window.d3; if (!m || !m.proj || !g || !g.geoMercator) return null;
  const p = g[m.proj.type]().rotate(m.proj.rotate);
  if (m.proj.parallels) p.parallels(m.proj.parallels);
  return PROJ[cid] = p.scale(m.proj.scale).translate(m.proj.translate);
}
// miejscowości spoza bazy: własne gracza (u) i dodane przez admina dla wszystkich (g)
let GLOBAL = [];
try { GLOBAL = JSON.parse(localStorage.getItem('xyx_places') || '[]'); } catch (e) {}
const clean = t => String(t).replace(/[<>&"'`\\]/g, '');
function registerCustom(s) {
  const touched = new Set();
  for (const l of LOCS) if (l._o) { Object.assign(l, l._o); delete l._o; delete l.nn; MAPS[l.c].pts[l.id] = [l.x, l.y]; touched.add(l.c); } // cofnij poprzednie edycje admina
  for (let i = LOCS.length - 1; i >= 0; i--) if (LOCS[i].u || LOCS[i].g) { const l = LOCS[i]; touched.add(l.c); delete LOC[l.id]; delete MAPS[l.c].pts[l.id]; LOCS.splice(i, 1); }
  const add = l => { const pr = projOf(l.c); if (!pr || !CN[l.c]) return;
    if (!l.cc) { let nd = 1e9, nr = null; for (const o of BYC[l.c] || []) { if (o.u || o.g) continue; const d2 = kmLL(l.la, l.lo, o.la, o.lo); if (d2 < nd) { nd = d2; nr = o; } } if (nr) { l.cc = nr.cc; l.rg = nr.rg; } }
    const p = pr([l.lo, l.la]); l.x = p[0]; l.y = p[1]; LOCS.push(l); LOC[l.id] = l; MAPS[l.c].pts[l.id] = p; touched.add(l.c); };
  for (const c of (s && s.custom) || []) add({ ...c, n: clean(c.n), port: !!c.port, pop: 0, f: false, u: true });
  for (const g of GLOBAL) if (g.ov) { // edycja / ukrycie miejscowości z bazy
    const l = LOC[g.id]; if (!l || l.u || l.g) continue;
    l._o = { n: l.n, t: l.t, pop: l.pop, port: l.port, la: l.la, lo: l.lo, x: l.x, y: l.y, hide: !!l.hide };
    delete l.nn; if (g.n) l.n = clean(g.n); if (g.t) l.t = g.t === 'm' ? 'm' : 'w'; if (g.pop != null) l.pop = +g.pop || 0; if (g.port != null) l.port = !!g.port;
    if (isFinite(g.la) && isFinite(g.lo) && (+g.la !== l.la || +g.lo !== l.lo)) { l.la = +g.la; l.lo = +g.lo; const pr = projOf(l.c); if (pr) { const p = pr([l.lo, l.la]); l.x = p[0]; l.y = p[1]; MAPS[l.c].pts[l.id] = p; } }
    l.hide = !!g.del && !(s && s.L && s.L[g.id]); touched.add(l.c);
  }
  for (const g of GLOBAL) if (!g.ov && (!g.del || (s && s.L && s.L[g.id]))) add({ id: g.id, c: g.c, n: clean(g.n), t: g.t === 'm' ? 'm' : 'w', la: +g.la, lo: +g.lo, port: !!g.port, ld: g.ld || g.c, pop: +g.pop || 0, f: false, g: true, hide: !!g.del });
  for (const cid of touched) BYC[cid] = LOCS.filter(l => l.c === cid && !l.hide).sort((a, b) => b.pop - a.pop);
  if (LM) LM.srcCid = null;
}
function placeAt(e, svg) {
  const cid = svg.parentNode.dataset.cid, pr = projOf(cid); if (!pr) { toast('Mapa niedostępna'); return; }
  const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
  const u = pt.matrixTransform(svg.getScreenCTM().inverse()), ll = pr.invert([u.x, u.y]);
  if (!ll) return;
  placeAtLL(cid, ll[1], ll[0]);
}
function placeAtLL(cid, la, lo) {
  const bx = MAPS[cid].box;
  if (lo < bx[0][0] || lo > bx[1][0] || la < bx[0][1] || la > bx[1][1]) { toast('Poza obszarem tego kontynentu'); return; }
  let near = null, nd = 1e9;
  for (const l of BYC[cid]) { const d = kmLL(la, lo, l.la, l.lo); if (d < nd) { nd = d; near = l; } }
  const adm = isAdmin();
  if (!near) { toast('Brak miejscowości na tym kontynencie'); return; }
  if (!adm && nd > 400) { toast('Za daleko od innych miejscowości'); return; }
  if (!adm && nd < 6) { toast(`Za blisko: ${near.n}`); return; }
  const coastNear = LOCS.some(l => l.c === cid && l.port && !l.u && kmLL(la, lo, l.la, l.lo) < 25);
  ui.np = { c: cid, la: +la.toFixed(4), lo: +lo.toFixed(4), near: near.id, nd, ld: near.ld, port: coastNear, t: 'w', n: '', pop: '', adm };
  foundSheet();
}
function foundSheet() {
  const p = ui.np, near = LOC[p.near];
  $('modal').hidden = false;
  $('modal').innerHTML = `<div class="sheet"><div class="row"><b class="grow" style="font-size:17px">Nowa miejscowość — ${CN[p.c].n}</b><button class="btn s" data-a="close">Anuluj</button></div>
    <div class="mut small" style="margin-top:4px">${p.la.toFixed(2).replace('.', ',')}°, ${p.lo.toFixed(2).replace('.', ',')}° · najbliżej: ${esc(near.n)} (${kmTxt(p.nd)})${p.port ? ' · nad morzem' : ''}</div>
    <label class="f" for="npName">Nazwa</label><input id="npName" data-np="n" maxlength="22" placeholder="np. Matiowo" value="${esc(p.n)}">
    <label class="f">Typ</label>
    ${['w', 'm'].map(t => `<button class="wz-opt ${p.t === t ? 'on' : ''}" data-a="npSet" data-v="${t}"><b>${TYPE[t].n}${p.adm ? '' : ' — ' + money(FOUND[t])}</b><span>${TYPE[t].d}</span></button>`).join('')}
    ${p.adm ? `<label class="f" for="npPop">Ludność (opcjonalnie)</label><input id="npPop" data-np="pop" type="number" inputmode="numeric" min="0" value="${esc(p.pop)}" placeholder="np. 2500">
      <button class="toggle ${p.port ? 'on' : ''}" data-a="npPort" style="margin-top:10px;width:100%;min-height:44px">Port (wybrzeże): ${p.port ? 'tak' : 'nie'}</button>`
      : p.port ? '<div class="mut small">Leży nad morzem — będzie można zbudować port.</div>' : ''}
    <div id="npErr" class="warn"></div>
    <div class="btns">${p.adm ? '<button class="btn p" data-a="npFound">Dodaj dla wszystkich graczy</button>'
      : `<button class="btn p" data-a="npFound" ${!canC(S, homeCur(), FOUND[p.t]) ? 'disabled' : ''}>Załóż — ${mH(FOUND[p.t])}</button>`}</div></div>`;
}

// ================== MAPA SZCZEGÓŁOWA (MapLibre + OpenFreeMap: drogi, zabudowa; wymaga internetu) ==================
const MSTYLES = { caros: 'Ciemna 3D (Nocna zmiana)', szklo: 'Granatowa 3D (Szkło)', liberty: 'Jasna 3D (Hala)', fiord: 'Granatowa płaska', dark: 'Ciemna płaska' };
const styleUrl = k => 'https://tiles.openfreemap.org/styles/' + (k === 'caros' || k === 'szklo' ? 'liberty' : k);
// styl CAR OS: „Liberty” z OpenFreeMap przemalowany na ciemno + własne budynki 3D (port z CarMapStyle.kt)
const CPD = { bg: '#0B0E12', water: '#0C1A25', green: '#0E1914', building: '#171C23', aero: '#1A1F27', pier: '#151A21', land: '#10141A',
  lWater: '#15344B', lBoundary: '#3A404A', lRail: '#262C34', lCasing: '#06080B', lMotorway: '#677180', lPrimary: '#535C69', lSecondary: '#434B56',
  lPath: '#232931', lAero: '#2B313A', lRoad: '#333A44', text: '#C3C9D0', textPoi: '#8C96A3', textWater: '#4E7FA3', halo: '#0A0C0F', b0: '#1B212A', b1: '#232B36', b2: '#2C3644' };
const CPS = { bg: '#0A0F1F', water: '#0A1C33', green: '#0C1826', building: '#141A31', aero: '#171E38', pier: '#131A2E', land: '#0D1327',
  lWater: '#1B4870', lBoundary: '#4A4F7A', lRail: '#222944', lCasing: '#060914', lMotorway: '#7484D0', lPrimary: '#5A64A6', lSecondary: '#454E86',
  lPath: '#1E2544', lAero: '#283055', lRoad: '#333B66', text: '#CBD3F2', textPoi: '#8F99C6', textWater: '#5FA7D8', halo: '#070A16', b0: '#19203F', b1: '#222B55', b2: '#2D386E' };
function applyCaros(map, CP = CPD) {
  const has = (id, ...k) => k.some(x => id.includes(x));
  const L = map.getStyle().layers;
  for (const ly of L) {
    const id = ly.id.toLowerCase(), set = (p, v) => { try { map.setPaintProperty(ly.id, p, v); } catch (e) {} };
    try {
      if (ly.type === 'background') set('background-color', CP.bg);
      else if (ly.type === 'fill') {
        if (ly.paint && ly.paint['fill-pattern']) { map.setLayoutProperty(ly.id, 'visibility', 'none'); continue; }
        const c = has(id, 'water', 'ocean', 'lake', 'river') ? CP.water : has(id, 'park', 'wood', 'forest', 'grass', 'wetland', 'landcover', 'scrub', 'farmland', 'meadow') ? CP.green
          : has(id, 'building') ? CP.building : has(id, 'aeroway', 'runway') ? CP.aero : has(id, 'pier', 'bridge') ? CP.pier : CP.land;
        set('fill-color', c); set('fill-outline-color', c);
      } else if (ly.type === 'line') {
        const c = has(id, 'waterway', 'water', 'river', 'stream', 'canal') ? CP.lWater : has(id, 'boundary', 'admin') ? CP.lBoundary : has(id, 'rail', 'transit') ? CP.lRail
          : has(id, 'casing') ? CP.lCasing : has(id, 'motorway', 'trunk') ? CP.lMotorway : has(id, 'primary') ? CP.lPrimary : has(id, 'secondary', 'tertiary') ? CP.lSecondary
          : has(id, 'path', 'footway', 'cycle', 'track', 'pedestrian', 'steps') ? CP.lPath : has(id, 'aeroway', 'runway', 'taxiway') ? CP.lAero : CP.lRoad;
        set('line-color', c);
      } else if (ly.type === 'symbol') {
        const poi = has(id, 'poi');
        set('text-color', has(id, 'water') ? CP.textWater : poi ? CP.textPoi : CP.text); set('text-halo-color', CP.halo); set('text-halo-width', 1.4);
        set('icon-opacity', poi ? .55 : .85);
      } else if (ly.type === 'fill-extrusion' || ly.type === 'raster' || ly.type === 'hillshade') map.setLayoutProperty(ly.id, 'visibility', 'none');
    } catch (e) {}
  }
  const src = Object.keys(map.getStyle().sources).find(k => k === 'openmaptiles') || Object.keys(map.getStyle().sources)[0];
  const firstSym = (L.find(l => l.type === 'symbol') || {}).id;
  if (src && !map.getLayer('xy-bld3d')) try {
    map.addLayer({ id: 'xy-bld3d', type: 'fill-extrusion', source: src, 'source-layer': 'building', minzoom: 14,
      paint: { 'fill-extrusion-color': ['interpolate', ['linear'], ['coalesce', ['get', 'render_height'], 6], 0, CP.b0, 30, CP.b1, 120, CP.b2],
        'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 14, 0, 15.5, ['coalesce', ['get', 'render_height'], 6]],
        'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0], 'fill-extrusion-opacity': .92, 'fill-extrusion-vertical-gradient': true } }, firstSym);
  } catch (e) {}
  try { map.setLight({ anchor: 'viewport', color: '#ffffff', intensity: .5, position: [1.15, 210, 30] }); } catch (e) {}
}
class TiltCtl { // przycisk 3D / 2D
  onAdd(map) { this.m = map; const d = this.d = document.createElement('div'); d.className = 'maplibregl-ctrl maplibregl-ctrl-group';
    d.innerHTML = '<button type="button" class="tiltbtn" aria-label="Widok 3D / 2D">2D</button>';
    d.firstChild.onclick = () => { const p = map.getPitch() > 5 ? 0 : 55; map.easeTo({ pitch: p, duration: 600 }); };
    map.on('pitchend', () => { d.firstChild.textContent = map.getPitch() > 5 ? '2D' : '3D'; }); return d; }
  onRemove() { this.d.remove(); }
}
let LM = null;
function lmapOn() { return (!S || S.mapMode !== 'svg') && !ui.noGL && !!window.maplibregl && navigator.onLine !== false; }
function ensureLM() {
  if (LM) return LM;
  const el = document.createElement('div'); el.className = 'lmapL';
  const sty = mapSt();
  let map;
  try {
    map = new maplibregl.Map({ container: el, style: styleUrl(sty), center: [14.55, 53.43], zoom: 9, pitch: 50, maxPitch: 70,
      attributionControl: { compact: true }, dragRotate: false, pitchWithRotate: false });
  } catch (e) { ui.noGL = true; toast('Ten telefon nie obsługuje mapy szczegółowej — mapa prosta'); return null; }
  map.touchZoomRotate.disableRotation();
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-left');
  map.addControl(new TiltCtl(), 'top-left');
  LM = { map, el, sty, cid: null, mk: [], ready: false, srcCid: null };
  map.on('style.load', () => { LM.ready = true; LM.srcCid = null; LM.dpSig = null; setupLayers(); drawLM(); drawDP(); });
  map.on('error', e => { if (!LM.ready && !LM.err) { LM.err = true; toast('Mapa szczegółowa się nie wczytała (internet?) — Ustawienia → Mapa'); } });
  map.on('movestart', e => { if (e.originalEvent) ui.gesture = true; });
  map.on('moveend', () => { ui.gesture = false; });
  map.on('click', e => {
    if (ui.placeB && S) { placeBld(e.lngLat.lat, e.lngLat.lng); return; }
    if (S && ui.dp && ui.tab === 'logistyka' && map.getLayer('xy-dp-c')) {
      const f = map.queryRenderedFeatures([[e.point.x - 16, e.point.y - 16], [e.point.x + 16, e.point.y + 16]], { layers: ['xy-dp-c'] }).find(x => x.properties.i >= 0);
      if (f) { act('dpSel', { i: String(f.properties.i) }); return; }
    }
    const bb = [[e.point.x - 12, e.point.y - 12], [e.point.x + 12, e.point.y + 12]];
    const fc = S && !ui.dp && map.getLayer('xy-ct-c') && map.queryRenderedFeatures([[e.point.x - 16, e.point.y - 16], [e.point.x + 16, e.point.y + 16]], { layers: ['xy-ct-c', 'xy-ct-h'] })[0];
    if (fc) { act('ctSend', { id: fc.properties.id }); return; }
    const fb = map.getLayer('xy-bld-c') && map.queryRenderedFeatures(bb, { layers: ['xy-bld-c', 'xy-bld-s'] })[0];
    if (fb && S) { bldSheet(fb.properties); return; }
    const fp = S && map.getLayer('xy-plot-f') && map.queryRenderedFeatures(bb, { layers: ['xy-3d-e', 'xy-plot-f'] })[0];
    if (fp) { bldSheet(fp.properties); return; }
    const f = map.queryRenderedFeatures([[e.point.x - 10, e.point.y - 10], [e.point.x + 10, e.point.y + 10]], { layers: PL_LAYERS.map(x => x[0]) })[0];
    if (!S && ADM.on) { if (f) admEdit(f.properties.id); else placeAtLL(LM.cid, e.lngLat.lat, e.lngLat.lng); return; }
    if (ui.place) { placeAtLL(LM.cid, e.lngLat.lat, e.lngLat.lng); return; }
    if (f) act('bl', { l: f.properties.id, fromMap: '1' });
  });
  return LM;
}
// warstwy naszych miejscowości: większe miasta widać wcześniej, wsie dopiero po przybliżeniu
const PL_LAYERS = [['xy-big', 5e5, 1e12, 0], ['xy-mid', 1e5, 5e5, 4.5], ['xy-small', 1e4, 1e5, 6.5], ['xy-vil', 0, 1e4, 8.5]];
// ===== BUDYNKI NA MAPIE (Twoje i innych graczy) =====
const townR = l => l.t === 'm' ? clamp(2 + Math.sqrt((l.pop || 1e4) / 1e4) * .8, 2, 12) : 1.5; // promień zabudowy w km
function offLL(la, lo, km, deg) { const r = deg * Math.PI / 180; return [la + km / 111.32 * Math.cos(r), lo + km / (111.32 * Math.cos(la * Math.PI / 180)) * Math.sin(r)]; }
function autoPos(lid, key) { // stałe „losowe” miejsce w obrębie miejscowości
  const l = LOC[lid], h = hashS(String(key) + lid), R = townR(l);
  return offLL(l.la, l.lo, R * (.15 + ((h >>> 8) % 1000) / 1000 * .6), h % 360).map(v => +v.toFixed(5));
}
const M2LA = m => m / 111320, M2LO = (m, la) => m / (111320 * Math.cos(la * Math.PI / 180));
const PSLOT = [[], [[0, 0]], [[-.25, 0], [.25, 0]], [[-.25, -.22], [.25, -.22], [0, .24]], [[-.25, -.25], [.25, -.25], [-.25, .25], [.25, .25]], [[-.29, -.29], [.29, -.29], [-.29, .29], [.29, .29], [0, 0]]];
const rotXY = (x, y, deg) => { if (!deg) return [x, y]; const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return [x * c - y * s, x * s + y * c]; };
function pLayout(p, n) { // pozycje elementów na działce: [la, lo, bok komórki w m] (z obrotem działki)
  const s = pSide(p), sl = PSLOT[clamp(n, 1, 5)], cell = s * (n <= 1 ? .6 : n === 2 ? .4 : .34);
  return sl.map(([fx, fy]) => { const [x, y] = rotXY(fx * s, fy * s, p.rot || 0); return [p.la - M2LA(y), p.lo + M2LO(x, p.la), cell]; });
}
// ----- kompleksy działek: układ dołączonych działek, obrót, łączenie -----
const SD_N = ['północ', 'wschód', 'południe', 'zachód'], SD_V = [[0, -1], [1, 0], [0, 1], [-1, 0]];
function cxLay(L) { // ustawia dołączone działki przy bokach działek, do których są dołączone (kompleks obraca się razem)
  const P = plots(L), by = {}, M = cxMap(L); for (const p of P) by[p.id] = p;
  const kids = {}; for (const p of P) if (p.att && by[p.att.to]) (kids[p.att.to] = kids[p.att.to] || []).push(p);
  const go = (a, rot, d = 0) => { for (const c of kids[a.id] || []) { if (d > 30) return; const sa = pSide(a), sc = pSide(c), dd = sa / 2 + sc / 2, [vx, vy] = SD_V[c.att.sd] || [1, 0], [x, y] = rotXY(vx * dd, vy * dd, rot);
    c.la = +(a.la - M2LA(y)).toFixed(6); c.lo = +(a.lo + M2LO(x, a.la)).toFixed(6); c.rot = rot; go(c, rot, d + 1); } };
  for (const p of P) if (M[p.id] === p.id) go(p, p.rot || 0);
}
const cxIds = (L, pid) => { const M = cxMap(L), k = M[pid] ?? pid; return new Set(plots(L).filter(p => (M[p.id] ?? p.id) === k).map(p => p.id)); };
const cxMain = (L, pid) => { const M = cxMap(L); return plots(L).find(p => p.id === (M[pid] ?? pid)); };
const sdTaken = (L, a) => { const t = new Set(); for (const p of plots(L)) if (p.att && p.att.to === a.id) t.add(p.att.sd); if (a.att) t.add((a.att.sd + 2) % 4); return t; };
function trBox(lid, b) { // dowóz wsadu z innej działki — w drodze
  const L = S.L[lid], xs = L ? trOf(L, b) : []; if (!xs.length) return '';
  return `<div class="trL">🚜 Dowóz z innej działki: ${xs.sort((x, y) => x.t - y.t).slice(0, 3).map(x => `${uq(x.q, x.g)} ${G[x.g].n.toLowerCase()} (${esc(x.fn)}, ${kmTxt(x.km)}) — za ${durTxt(x.t - S.clock)}`).join('; ')}${xs.length > 3 ? ` i ${xs.length - 3} więcej` : ''}</div>`;
}
function posOf(lid, b) {
  const L = S && S.L[lid], p = L && b.p && plots(L).find(x => x.id === b.p);
  if (p) { const it = pItems(L, p), q = pLayout(p, it.length)[it.indexOf(b)]; if (q) return [q[0], q[1]]; }
  if (!(isFinite(b.la) && isFinite(b.lo))) [b.la, b.lo] = autoPos(lid, b.id); return [b.la, b.lo];
}
const rotS = p => pSide(p) * (Math.abs(Math.cos((p.rot || 0) * Math.PI / 180)) + Math.abs(Math.sin((p.rot || 0) * Math.PI / 180))); // bok obrysu obróconej działki
function rectsNear(lid, skip) { // działki (Twoje i innych graczy) w tej miejscowości; skip — id albo zbiór id (kompleks)
  const R = [], L = S.L[lid], me = USER && USER.uid, sk = id => skip instanceof Set ? skip.has(id) : id === skip;
  if (L) for (const p of plots(L)) if (!sk(p.id)) R.push({ la: p.la, lo: p.lo, s: rotS(p) });
  for (const o of OTH) if (o.uid !== me) for (const p of o.p || []) if (p.lid === lid) R.push({ la: p.la, lo: p.lo, s: rotS(p) });
  return R;
}
function spotErr(lid, la, lo, side, skip) {
  const l = LOC[lid], R = townR(l);
  if (kmLL(la, lo, l.la, l.lo) + side * .71 / 1000 > R) return `Za daleko od centrum: ${l.n} (max ${String(+R.toFixed(1)).replace('.', ',')} km)`;
  const c = Math.cos(la * Math.PI / 180);
  for (const r of rectsNear(lid, skip)) { const h = (side + r.s) / 2 + 4;
    if (Math.abs(lo - r.lo) * 111320 * c < h && Math.abs(la - r.la) * 111320 < h) return 'Tu już jest działka — wybierz wolne miejsce'; }
  return '';
}
function findSpot(lid, side, skip) {
  for (let i = 0; i < 120; i++) { const [la, lo] = autoPos(lid, `p${i}_${skip || ''}_${side}`); if (!spotErr(lid, la, lo, side, skip)) return [la, lo]; }
  return null;
}
const DCOL = { uprawa: '#c2a23a', hodowla: '#9c5a3c', lesn: '#2f7d4a', wydob: '#6b7280', pasza: '#b58b3d', spoz: '#d08a4a', slod: '#a0522d', alko: '#7c4a8c', odziez: '#4a7bc8',
  tekst: '#5a8fb8', mieso: '#b04848', papier: '#8c9a5a', drzew: '#8a6a44', metal: '#7d8590', plast: '#3fa3a8', chem: '#c8a52a', elektr: '#3a6fd8', mech: '#56606e' };
let ROTD = 0; // obrót rysowanej działki (stopnie)
function boxF(la, lo, cx, cy, w, d, h, c, b0 = 0, pr = {}) { // prostokąt w metrach względem (la, lo); y rośnie na południe
  const P = (x, y) => { [x, y] = rotXY(x, y, ROTD); return [lo + M2LO(x, la), la - M2LA(y)]; }, x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - d / 2, y1 = cy + d / 2;
  return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[P(x0, y0), P(x1, y0), P(x1, y1), P(x0, y1), P(x0, y0)]] }, properties: { h, b: b0, c, ...pr } };
}
let PKOCC = .6; // zajętość parkingu rysowanego teraz (0–1)
function boxMP(la, lo, R, h, c, b0 = 0, pr = {}) { // wiele prostokątów (cx, cy, w, d w metrach) jako jedna bryła — mniej obiektów na mapie
  const P = (x, y) => { [x, y] = rotXY(x, y, ROTD); return [lo + M2LO(x, la), la - M2LA(y)]; };
  return { type: 'Feature', geometry: { type: 'MultiPolygon', coordinates: R.map(([cx, cy, w, d]) => { const x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - d / 2, y1 = cy + d / 2; return [[P(x0, y0), P(x1, y0), P(x1, y1), P(x0, y1), P(x0, y0)]]; }) }, properties: { h, b: b0, c, ...pr } };
}
function shape3d(t, la, lo, c, pr) { // bryły budynku na komórce o boku c metrów
  const F = [], k = clamp(c / 40, .6, 1.8), bx = (x, y, w, d, h, col, b0 = 0) => F.push(boxF(la, lo, x * c, y * c, w * c, d * c, h * k, col, b0 * k, pr));
  if (t === 'gar') { bx(0, 0, .95, .62, 6, '#3b4a5c'); bx(0, .31, .7, .02, 4.6, '#d6dde5'); bx(-.3, -.33, .25, .04, 1, '#e0823f'); return F; }
  if (t === 'park') { // rzędy miejsc 2,6×5 m i alejki 6 m (na małej komórce w mniejszej skali); auta = ilu ludzi jest na zmianie
    const u = clamp(c / 60, .35, 1), m = 2 * u, bw = 2.6 * u, bl = 5 * u, ai = 6 * u, MD = 2 * bl + ai + u, x0 = -c / 2 + m + ai, x1 = c / 2 - m, y0 = -c / 2 + m;
    const nb = Math.max(1, Math.floor((x1 - x0) / bw)), nm = Math.max(1, Math.floor((c - 2 * m + u) / MD)), ln = [], cars = {}, occ = PKOCC;
    const CC = ['#c8ccd2', '#2b2f36', '#a83a32', '#2f5fa8', '#e6e6e6', '#5b6168', '#7a8a3c', '#c9a227'], key = la.toFixed(5) + lo.toFixed(5);
    F.push(boxF(la, lo, 0, 0, c * .97, c * .97, .22, '#2c3035', 0, pr), boxF(la, lo, -c / 2 + m + ai / 2, 0, ai, c - 2 * m, .24, '#3a3e44', 0, pr));
    for (let j = 0; j < nm; j++) for (const ry of [y0 + j * MD + bl / 2, y0 + j * MD + bl * 1.5 + ai]) {
      if (ry + bl / 2 > c / 2 - m + .01) continue;
      for (let i = 0; i <= nb; i++) ln.push([x0 + i * bw, ry, .14 * u + .06, bl]);
      for (let i = 0; i < nb; i++) { const h = hashS(key + ':' + j + ':' + ry.toFixed(1) + ':' + i); if ((h % 1000) / 1000 < occ) (cars[CC[h % CC.length]] = cars[CC[h % CC.length]] || []).push([x0 + (i + .5) * bw, ry, 1.8 * u, 4.4 * u]); } }
    F.push(boxMP(la, lo, ln, .27, '#e8eaed', 0, pr)); for (const col in cars) F.push(boxMP(la, lo, cars[col], 1.5 * u + .3, col, .3, pr));
    return F; }
  if (t === 'mag') { bx(0, 0, .95, .7, 11, '#8b97a6'); bx(0, 0, .95, .12, 2, '#5b6573', 11); for (const x of [-.3, 0, .3]) bx(x, .36, .18, .02, 5, '#e0823f'); return F; }
  const d = B[t] ? B[t].d : 'mech', col = DCOL[d] || '#777';
  if (d === 'uprawa' || d === 'pasza') { bx(0, 0, 1, 1, .3, d === 'pasza' ? '#8a7a3a' : '#6b8a2a'); bx(-.15, .1, .5, .38, 8, '#8b3a2b'); bx(.3, -.2, .16, .16, 16, '#c9ccd1'); bx(.3, .05, .16, .16, 14, '#c9ccd1'); }
  else if (d === 'hodowla') { bx(0, -.2, .9, .24, 6, col); bx(0, .14, .9, .24, 6, col); bx(.38, .4, .14, .14, 13, '#c9ccd1'); }
  else if (d === 'lesn') { for (const [x, y, h] of [[-.3, -.3, 14], [0, -.32, 17], [.3, -.28, 13], [-.32, .02, 16], [.02, 0, 19], [.3, .04, 15], [-.28, .32, 13], [.04, .3, 16], [.32, .32, 14]]) bx(x, y, .2, .2, h, t === 'pl_kau' ? '#3e7d3a' : '#25643a'); }
  else if (d === 'wydob') { bx(-.15, .1, .6, .45, 8, '#4b5563'); bx(.3, -.25, .14, .14, 32, '#9aa3ad'); bx(.28, .28, .34, .3, 5, '#5b4a3a'); }
  else if (HEAVY.has(d)) { bx(-.08, -.08, .78, .55, 15, col); bx(-.08, -.08, .6, .1, 3, '#c9ccd1', 15); bx(.36, .3, .1, .1, 48, '#9ca3af'); bx(-.3, .32, .22, .22, 11, '#8a939e'); }
  else { bx(-.05, -.05, .8, .55, 10, col); bx(-.32, .3, .3, .25, 14, '#cfd6de'); bx(.3, .32, .26, .2, 4, '#e3e7ec'); }
  return F;
}
function fence(p, col, pr, open) { const s = pSide(p), t = .7, F = [], gw = Math.max(10, s * .055 + 3); // open — boki połączone z sąsiednią działką kompleksu (bez płotu); wjazd — brama w płocie
  [[0, -s / 2, s, t], [s / 2, 0, t, s], [0, s / 2, s, t], [-s / 2, 0, t, s]].forEach(([x, y, w, d], i) => { if (open && open.has(i)) return;
    if (p.wj === i) { const hz = i % 2 === 0, L = (s - gw) / 2, o = gw / 2 + L / 2; for (const k of [-1, 1]) F.push(boxF(p.la, p.lo, hz ? x + k * o : x, hz ? y : y + k * o, hz ? L : t, hz ? t : L, 2.2, col, 0, pr));
      for (const k of [-1, 1]) F.push(boxF(p.la, p.lo, hz ? x + k * gw / 2 : x, hz ? y : y + k * gw / 2, 1.2, 1.2, 3.2, '#c9cdd2', 0, pr)); return; }
    F.push(boxF(p.la, p.lo, x, y, w, d, 2.2, col, 0, pr)); });
  return F; }
function plotDeco(p, ly, pr) { // trawa, uliczki, chodniki, place pod budynkami, drzewa, droga dojazdowa — żeby działka wyglądała jak zakład, nie jak pole
  const s = pSide(p), F = [], aw = Math.max(3.5, s * .055), sw = Math.max(1, s * .016), e = s - 1.6, B0 = (x, y, w, d, h, c, b = 0) => F.push(boxF(p.la, p.lo, x, y, w, d, h, c, b, pr));
  B0(0, 0, e, e, .05, '#4c7a38');                                                     // trawa
  B0(0, 0, e, aw, .1, '#3a3e44'); B0(0, 0, aw, e, .1, '#3a3e44');                      // uliczki (krzyż przez działkę)
  for (const o of [-1, 1]) { B0(0, o * (aw / 2 + sw / 2), e, sw, .16, '#b7bcc3'); B0(o * (aw / 2 + sw / 2), 0, sw, e, .16, '#b7bcc3'); } // chodniki
  for (const q of ly) if (q) F.push(boxF(q[0], q[1], 0, 0, q[2] * 1.04, q[2] * 1.04, .2, '#8b9198', 0, pr));        // betonowe place pod budynkami
  const n = ly.length, sl = n ? PSLOT[clamp(n, 1, 5)] : [], cr = clamp(s * .03, 3, 6), cl = s * (n <= 1 ? .6 : n === 2 ? .4 : .34) * .52, inn = s / 2 - cr / 2 - 1.5, K = clamp(Math.round(s / 15), 2, 16), T1 = [], T2 = [];
  const tr = (x, y) => { if (Math.abs(x) < aw / 2 + sw + cr || Math.abs(y) < aw / 2 + sw + cr || sl.some(([fx, fy]) => Math.abs(x - fx * s) < cl + cr / 2 && Math.abs(y - fy * s) < cl + cr / 2)) return;
    T1.push([x, y, .8, .8]); T2.push([x, y, cr, cr]); };
  for (let i = 0; i < K; i++) { const v = -inn + (i + .5) * (2 * inn / K); for (const [x, y] of [[v, -inn], [v, inn], [-inn, v], [inn, v]]) tr(x, y); }
  if (T1.length) F.push(boxMP(p.la, p.lo, T1, 2, '#6b4a2f', 0, pr), boxMP(p.la, p.lo, T2, cr * 1.9, '#2f6a34', 1.8, pr));
  if (p.wj != null) { const [vx, vy] = SD_V[p.wj], Lm = wjLen(p, p.wj), hz = vx !== 0, d0 = s / 2 + Lm / 2, d1 = s / 2 + Lm + 4.5, SL = Math.max(s * 1.4, 140); // droga do ulicy i kawałek ulicy
    B0(vx * d0, vy * d0, hz ? Lm : 7, hz ? 7 : Lm, .1, '#3a3e44');
    if (!(p.rd && p.rd.sd === p.wj)) { B0(vx * d1, vy * d1, hz ? 9 : SL, hz ? SL : 9, .1, '#30343a');
    const DL = []; for (let k = -SL / 2 + 6; k < SL / 2 - 4; k += 12) DL.push([hz ? vx * d1 : k, hz ? k : vy * d1, hz ? .35 : 4, hz ? 4 : .35]); F.push(boxMP(p.la, p.lo, DL, .14, '#e9e2c4', 0, pr)); } }
  return F;
}
function plotGeo() { // ziemia + płot + budynki 3D (Twoje i innych)
  const G2 = [], E = [], me = USER && USER.uid;
  const one = (p, items, col, pr, open) => {
    const s = pSide(p), ly = pLayout(p, items.length); ROTD = p.rot || 0;
    if (p.pk) { const L = pr.own && S && S.L[pr.lid], e = L && pkStat(L)[cxMap(L)[p.id] ?? p.id]; PKOCC = L ? (e && e.wj && e.cap ? Math.min(1, e.need / e.cap) : 0) : .6; } G2.push(boxF(p.la, p.lo, 0, 0, s, s, 0, col, 0, pr)); E.push(...plotDeco(p, ly.slice(0, items.length), pr), ...fence(p, col, pr, open));
    items.forEach((t, i) => { const q = ly[i]; if (q) E.push(...shape3d(t, q[0], q[1], q[2], pr)); }); ROTD = 0;
  };
  if (S) for (const lid in S.L) { const L = S.L[lid]; if (!LOC[lid]) continue; const by = {}, op = {}; for (const p of plots(L)) by[p.id] = p;
    for (const p of plots(L)) if (p.att && by[p.att.to]) { (op[p.id] = op[p.id] || new Set()).add((p.att.sd + 2) % 4); (op[p.att.to] = op[p.att.to] || new Set()).add(p.att.sd); }
    for (const p of plots(L)) one(p, pItems(L, p).map(x => typeof x === 'string' ? x : x.t), S.color, { own: 1, lid, pid: p.id }, op[p.id]); }
  for (const o of OTH) { if (o.uid === me) continue;
    for (const p of o.p || []) if (isFinite(p.la) && isFinite(p.lo) && PSZ[p.sz]) one(p, [...(p.g ? ['gar'] : []), ...(p.mg ? ['mag'] : []), ...(p.pk ? ['park'] : []), ...(p.b || [])].filter(t => t === 'gar' || t === 'mag' || t === 'park' || B[t]), '#9aa4ae',
      { own: 0, uid: o.uid, lid: p.lid || '', t: (p.b && p.b[0]) || 'plot', l: p.lv || 1 }); }
  return { ground: G2, ext: E };
}
const KIND = t => { if (t === 'gar' || t === 'mag') return 'garage'; const d = B[t] && B[t].d; return d === 'uprawa' || d === 'hodowla' ? 'farm' : d === 'lesn' ? 'tree' : d === 'wydob' ? 'mine' : 'factory'; };
const bName = t => t === 'gar' ? 'Garaż' : t === 'mag' ? 'Magazyn' : t === 'plot' ? 'Działka' : B[t] ? B[t].n : t;
let OTH = []; // budynki innych graczy (Firestore /bld)
function iconImg(kind) { // białe ikonki rysowane na płótnie
  const n = 64, c = document.createElement('canvas'); c.width = c.height = n; const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.strokeStyle = '#fff'; g.lineWidth = 5; g.lineJoin = 'round'; g.beginPath();
  if (kind === 'factory') { g.moveTo(10, 52); g.lineTo(10, 30); g.lineTo(22, 22); g.lineTo(22, 30); g.lineTo(34, 22); g.lineTo(34, 30); g.lineTo(44, 22); g.lineTo(44, 10); g.lineTo(52, 10); g.lineTo(52, 52); g.closePath(); g.fill(); }
  else if (kind === 'farm') { g.moveTo(10, 30); g.lineTo(32, 12); g.lineTo(54, 30); g.lineTo(54, 52); g.lineTo(10, 52); g.closePath(); g.fill(); g.fillStyle = '#000'; g.globalCompositeOperation = 'destination-out'; g.fillRect(26, 36, 12, 16); }
  else if (kind === 'tree') { g.moveTo(32, 8); g.lineTo(52, 40); g.lineTo(12, 40); g.closePath(); g.fill(); g.fillRect(28, 38, 8, 16); }
  else if (kind === 'mine') { g.moveTo(8, 52); g.quadraticCurveTo(32, 14, 56, 52); g.closePath(); g.fill(); g.lineWidth = 6; g.beginPath(); g.moveTo(20, 14); g.lineTo(44, 38); g.moveTo(14, 20); g.quadraticCurveTo(24, 6, 38, 10); g.stroke(); }
  else { g.fillRect(6, 24, 34, 20); g.fillRect(40, 30, 16, 14); g.beginPath(); g.arc(18, 48, 6, 0, 7); g.arc(46, 48, 6, 0, 7); g.fill(); } // garaż: ciężarówka
  return g.getImageData(0, 0, n, n);
}
function bldFeatures() {
  const F = [], me = S ? USER && USER.uid : null;
  if (S) for (const lid in S.L) {
    const L = S.L[lid], l = LOC[lid]; if (!l) continue;
    for (const b of L.bld) { const [la, lo] = posOf(lid, b); F.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [lo, la] },
      properties: { own: 1, ic: 'ic-' + KIND(b.t), col: S.color, lb: `${bName(b.t)} ${b.l}`, lid, pid: b.p || '' } }); }
    for (const p of plots(L)) if (p.mg) { const [la, lo] = pLayout(p, pUsed(L, p))[p.g ? 1 : 0]; F.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [lo, la] },
      properties: { own: 1, ic: 'ic-garage', col: S.color, lb: `Magazyn ${p.mg}`, lid, pid: p.id } }); }
    for (const p of plots(L)) if (p.pk) { const [la, lo] = pLayout(p, pUsed(L, p))[(p.g ? 1 : 0) + (p.mg ? 1 : 0)]; F.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [lo, la] },
      properties: { own: 1, ic: 'ic-garage', col: S.color, lb: `Parking ${pkCap(p)}`, lid, pid: p.id } }); }
    for (const p of plots(L)) if (p.g) { const [la, lo] = pLayout(p, pUsed(L, p))[0]; F.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [lo, la] },
      properties: { own: 1, ic: 'ic-garage', col: S.color, lb: `Garaż ${p.g}`, lid, pid: p.id } }); }
  }
  for (const p of OTH) { if (p.uid === me) continue;
    if (p.p) { for (const q of p.p) { const its = [...(q.g ? ['gar'] : []), ...(q.mg ? ['mag'] : []), ...(q.b || [])], ly = pLayout(q, its.length);
      its.forEach((t, i) => { const z = ly[i]; if (z) F.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [z[1], z[0]] },
        properties: { own: 0, ic: 'ic-' + KIND(t), col: p.color || '#8aa0b6', lb: `${bName(t)} · ${clean(p.name || '?')}`, uid: p.uid, t, l: q.lv || 1, lid: q.lid || '' } }); }); } continue; }
    for (const it of p.items || []) { if (!isFinite(it.la) || !isFinite(it.lo)) continue; F.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [it.lo, it.la] },
      properties: { own: 0, ic: 'ic-' + KIND(it.t), col: p.color || '#8aa0b6', lb: `${bName(it.t)} · ${clean(p.name || '?')}`, uid: p.uid, t: it.t, l: it.l || 1, lid: it.lid || '' } }); } }
  return F;
}
function circleGeo(la, lo, km) { const c = []; for (let i = 0; i <= 64; i++) { const [a, o] = offLL(la, lo, km, i * 360 / 64); c.push([o, a]); } return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [c] }, properties: {} }; }
// okienko po dotknięciu budynku
function bldSheet(p) {
  $('modal').hidden = false;
  if (p.own && p.pid) { plotSheet(p.lid, p.pid); return; }
  if (p.own) {
    const L = S.L[p.lid], l = LOC[p.lid], b = p.bid === 'gar' ? null : L.bld.find(x => x.id == p.bid);
    const d = b && B[b.t];
    $('modal').innerHTML = `<div class="sheet"><div class="row"><span class="dot" style="background:${esc(S.color)}"></span><b class="grow" style="font-size:17px">${b ? d.n + ' · poz. ' + b.l : 'Garaż · poz. ' + L.gar}</b><button class="btn s" data-a="close">Zamknij</button></div>
      <div class="mut small" style="margin:4px 0 8px">Twoja firma · ${flag(l.cc)} ${esc(l.n)}</div>
      ${b ? `<div class="card"><div class="flow">${flowTxt(d, capQ(b.t, b.l) * (1 + .08 * S.perk.prod), p.lid)}</div>${b.st ? `<div class="warn">${esc(b.st)}</div>` : ''}${trBox(p.lid, b)}</div>` : `<div class="card">${garUsed(S, p.lid)}/${garCap(S, p.lid)} pojazdów</div>`}
      <div class="btns"><button class="btn p" data-a="bMove" data-l="${p.lid}" data-id="${p.bid}">Przenieś na mapie</button><button class="btn" data-a="bGo" data-l="${p.lid}">Pokaż w Budowie</button></div></div>`;
  } else {
    const o = OTH.find(x => x.uid === p.uid) || {}, n = (o.items || []).length, l = LOC[p.lid];
    $('modal').innerHTML = `<div class="sheet"><div class="row"><span class="dot" style="background:${esc(o.color || '#8aa0b6')}"></span><b class="grow" style="font-size:17px">${esc(bName(p.t))} · poz. ${+p.l || 1}</b><button class="btn s" data-a="close">Zamknij</button></div>
      <div class="card" style="margin-top:10px"><table><tbody>
        <tr><td class="mut">Właściciel</td><td class="n"><b>${esc(o.name || '?')}</b></td></tr><tr><td class="mut">Prezes</td><td class="n">${esc(o.ceo || '—')}</td></tr>
        ${l ? `<tr><td class="mut">Miejscowość</td><td class="n">${flag(l.cc)} ${esc(l.n)}</td></tr>` : ''}
        <tr><td class="mut">Budynków firmy</td><td class="n">${n}</td></tr><tr><td class="mut">Wartość firmy</td><td class="n">${mH(o.worth || 0)}</td></tr>
        <tr><td class="mut">Aktywność</td><td class="n">${ago(o.ts)}</td></tr></tbody></table></div></div>`;
  }
}

function pLayBox(lid, L, p) { // ustawienie działki (obrót, przeniesienie) i kompleks połączonych działek
  const ids = cxIds(L, p.id), m = cxMain(L, p.id), parts = plots(L).filter(q => ids.has(q.id)), tk = sdTaken(L, p), l = LOC[lid];
  const slots = parts.reduce((a, q) => a + q.lv, 0), used = parts.reduce((a, q) => a + pUsed(L, q), 0), sd = ui.pjs;
  const near = plots(L).filter(q => !ids.has(q.id)).map(q => ({ q, d: Math.max(0, kmLL(p.la, p.lo, q.la, q.lo) * 1000 - rotS(p) / 2 - rotS(q) / 2) })).filter(x => x.d <= 250).sort((a, b) => a.d - b.d);
  return `<div class="card pLay"><div class="row"><b class="grow">${parts.length > 1 ? `🔗 Kompleks: ${parts.length} ${pl(parts.length, 'działka', 'działki', 'działek')}` : 'Ustawienie i łączenie'}</b>
      ${parts.length > 1 ? `<span class="mut small">zajęte ${used}/${slots} · wsad bez wózka</span>` : ''}</div>
    ${parts.length > 1 ? `<div class="mut small" style="margin:2px 0 6px">Wszystkie zakłady, magazyny i garaże w kompleksie dzielą wsad od razu. Każda działka ma swój poziom (do ${PMAX}).</div>` : ''}
    <div class="row pRotR"><span class="mut small grow">Obrót ${m.rot || 0}°${parts.length > 1 ? ' (cały kompleks)' : ''}</span>
      <button class="btn s" data-a="pRot" data-l="${lid}" data-p="${p.id}" data-v="-15" aria-label="Obróć w lewo">⟲ 15°</button><button class="btn s" data-a="pRot" data-l="${lid}" data-p="${p.id}" data-v="15" aria-label="Obróć w prawo">⟳ 15°</button>
      ${lmapOn() ? `<button class="btn s" data-a="pMove" data-l="${lid}" data-p="${p.id}">Przenieś${parts.length > 1 ? ' kompleks' : ''}</button>` : ''}</div>
    ${(() => { const e = pkStat(L)[cxMap(L)[p.id] ?? p.id] || { need: 0, cap: 0, wj: 0 }, wjP = parts.find(q => q.wj != null), att = sdTaken(L, p); // zajęte boki tej działki (połączone) — tam wjazdu nie ma
      return `<div class="pkBox ${e.need > 0 && e.eff < e.need ? 'bad' : ''}"><b>🅿️ Parking dla pracowników</b><span class="mut small">${e.need ? `na zmianie ${e.need} ${pl(e.need, 'osoba', 'osoby', 'osób')} · miejsc ${e.cap}${e.cap && !e.wj ? ' (bez wjazdu nie działa)' : ''}` : 'tu nikt nie pracuje'}${e.need && e.eff < e.need ? ` — <span class="neg">brakuje ${e.need - e.eff}</span>` : e.need ? ' ✓' : ''}</span></div>
        <label class="f">Wjazd z ulicy${wjP ? ` — jest: ${wjP === p ? SD_N[p.wj] : 'na innej działce kompleksu'} (droga ${wjLen(wjP, wjP.wj)} m)` : ' — bez niego parking nie działa'}</label>
        <div class="pSd">${SD_N.map((n, i) => `<button class="toggle ${p.wj === i ? 'on' : ''}" data-a="pWj" data-l="${lid}" data-p="${p.id}" data-v="${i}" ${att.has(i) || p.wj === i ? 'disabled' : ''} title="${att.has(i) ? 'tu jest połączona działka' : `droga ${wjLen(p, i)} m — ${mL(wjCost(lid, p, i), lid)}`}">${['⬆', '➡', '⬇', '⬅'][i]} ${n}<small>${att.has(i) ? 'połączona' : `${p.rd && p.rd.sd === i ? '🧲 ulica · ' : ''}${mL(wjCost(lid, p, i), lid)}`}</small></button>`).join('')}</div>`; })()}
    <label class="f">Dołącz nową działkę z boku${p.lv >= PMAX ? ' — ta jest już na maksa' : ''}</label>
    <div class="pSd">${SD_N.map((n, i) => `<button class="toggle ${sd === i ? 'on' : ''}" data-a="pJs" data-l="${lid}" data-p="${p.id}" data-v="${i}" ${tk.has(i) ? 'disabled' : ''}>${['⬆', '➡', '⬇', '⬅'][i]} ${n}</button>`).join('')}</div>
    ${sd != null && !tk.has(sd) ? `<div class="pSz">${PSZ.map((z, k) => { const c = plotCost(lid, k), lim = pCount(L, k) >= PLIM[l.t][k];
      return `<button class="btn ${k === p.sz ? 'p' : ''}" data-a="pJoin" data-l="${lid}" data-p="${p.id}" data-sd="${sd}" data-sz="${k}" ${lim || !canL(lid, c) || !canOp(lid) ? 'disabled' : ''}><b>${z.n}</b><small>${lim ? 'limit działek' : mL(c, lid)}</small></button>`; }).join('')}</div>` : ''}
    ${near.length ? `<label class="f">Połącz z działką obok</label>${near.slice(0, 4).map(({ q, d }) => `<button class="btn s pLnk" data-a="pLink" data-l="${lid}" data-p="${p.id}" data-v="${q.id}">🔗 ${pName(q)} poz. ${q.lv}${pItems(L, q).length ? ` · ${pItems(L, q).map(x => x === 'mag' ? 'magazyn' : x === 'gar' ? 'garaż' : x === 'park' ? 'parking' : B[x.t].n.toLowerCase()).slice(0, 2).join(', ')}` : ''} <span class="mut">· ${Math.round(d)} m</span></button>`).join('')}` : ''}
    ${p.att ? `<button class="btn s" data-a="pUnlink" data-l="${lid}" data-p="${p.id}" style="margin-top:8px">Odłącz tę działkę od kompleksu</button>` : ''}
  </div>`;
}
function plotSheet(lid, pid) {
  const L = S.L[lid], p = L && plots(L).find(x => x.id == pid); if (!p) return;
  const l = LOC[lid], it = pItems(L, p), fr = pFree(L, p), s = Math.round(pSide(p));
  $('modal').hidden = false;
  $('modal').innerHTML = `<div class="sheet"><div class="row"><span class="dot" style="background:${esc(S.color)}"></span><b class="grow" style="font-size:17px">${pName(p)} · poz. ${p.lv}</b><button class="btn s" data-a="close">Zamknij</button></div>
    <div class="mut small" style="margin:4px 0 8px">${flag(l.cc)} ${esc(l.n)} · ${s}×${s} m · zajęte ${it.length}/${p.lv}</div>
    <div class="card">${it.length ? it.map(x => x === 'mag'
        ? `<div class="row pit"><span class="grow">📦 <b>Magazyn</b> poz. ${p.mg}/${MAGMAX} <span class="mut small">· ${qty(invW(p.inv || {}))} / ${qty(magCapP(p))} t</span></span>
           ${p.mg < MAGMAX ? `<button class="btn s g" data-a="magUp" data-l="${lid}" data-p="${p.id}" ${!canL(lid, magUpCost(p)) ? 'disabled' : ''}>→ ${qty(MAGB[p.sz] * Math.pow(10, p.mg / (MAGMAX - 1)))} t — ${mL(magUpCost(p), lid)}</button>` : ''}</div>
           <div class="pMagIn small">${Object.entries(p.inv || {}).filter(([g, q]) => G[g] && q > 1e-3).map(([g, q]) => `<span>${G[g].n} <b>${uq(q, g)}</b></span>`).join('') || '<span class="mut">pusty</span>'}</div>${mlogHtml(p, 4)}`
        : x === 'park'
        ? (() => { const e = pkStat(L)[cxMap(L)[p.id] ?? p.id] || { need: 0, cap: 0, wj: 0 }; return `<div class="row pit"><span class="grow">🅿️ <b>Parking</b> poz. ${p.pk}/${PKMAX} <span class="mut small">· ${pkCap(p)} miejsc${e.need ? ` · na zmianie ${e.need} ${pl(e.need, 'osoba', 'osoby', 'osób')}${e.cap < e.need ? ` — <span class="neg">brakuje ${e.need - e.cap}</span>` : ' ✓'}` : ''}${e.wj ? '' : ' · <span class="neg">brak wjazdu z ulicy</span>'}</span></span>
           ${p.pk < PKMAX ? `<button class="btn s g" data-a="pkUp" data-l="${lid}" data-p="${p.id}" ${!canL(lid, pkUpCost(lid, p)) ? 'disabled' : ''}>+${PKB[p.sz]} miejsc — ${mL(pkUpCost(lid, p), lid)}</button>` : '<span class="mut small">maks. poziom</span>'}</div>`; })()
        : x === 'gar'
        ? `<div class="row pit"><span class="grow">🚚 <b>Garaż</b> poz. ${p.g} <span class="mut small">· ${garUsed(S, lid)}/${garCap(S, lid)} pojazdów · do: ${['dostawczaków', 'ciężarówek', 'TIR-ów'][p.sz]}</span></span>
           ${p.g >= GARMAX ? '<span class="mut small">maks. poziom</span>' : `<button class="btn s g" data-a="garUp" data-l="${lid}" data-p="${p.id}" ${!canL(lid, garUpP(p)) ? 'disabled' : ''}>+${GSLOT[p.sz]} miejsca — ${mL(garUpP(p), lid)}</button>`}</div>`
        : `<div class="row pit"><span class="grow"><b>${B[x.t].n}</b> poz. ${x.l}${x.st ? ` <span class="neg small">${esc(x.st)}</span>` : ''}<div class="flow">${flowTxt(B[x.t], capQ(x.t, x.l) * (1 + .08 * S.perk.prod), lid)}</div></span>
           <button class="btn s ${x.off ? 'p' : ''}" data-a="bOff" data-l="${lid}" data-id="${x.id}" data-p="${p.id}">${x.off ? '▶' : '⏸'}</button></div>`).join('')
      : '<span class="mut">Pusta działka.</span>'}</div>
    <div class="btns">
      ${fr > 0 ? `<button class="btn p" data-a="pBuild" data-l="${lid}" data-p="${p.id}">Buduj tutaj (${fr} wolne)</button>` : ''}
      ${fr > 0 && !p.g ? `<button class="btn g" data-a="pGar" data-l="${lid}" data-p="${p.id}" ${!canL(lid, garCost(p)) ? 'disabled' : ''}>Garaż — ${mL(garCost(p), lid)}</button>` : ''}
      ${fr > 0 && !p.mg ? `<button class="btn g" data-a="pMag" data-l="${lid}" data-p="${p.id}" ${!canL(lid, MAGC[p.sz]) ? 'disabled' : ''}>Magazyn ${qty(MAGB[p.sz])} t — ${mL(MAGC[p.sz], lid)}</button>` : ''}
      ${fr > 0 && !p.pk ? `<button class="btn g" data-a="pkUp" data-l="${lid}" data-p="${p.id}" ${!canL(lid, pkUpCost(lid, p)) ? 'disabled' : ''}>🅿️ Parking ${PKB[p.sz]} miejsc — ${mL(pkUpCost(lid, p), lid)}</button>` : ''}
      ${p.lv < PMAX ? `<button class="btn" data-a="pLv" data-l="${lid}" data-p="${p.id}" ${!canL(lid, pLvCost(lid, p)) ? 'disabled' : ''}>Poziom ${p.lv + 1} — ${mL(pLvCost(lid, p), lid)}</button>` : ''}
      ${p.sz < 2 ? `<button class="btn" data-a="pSize" data-l="${lid}" data-p="${p.id}" ${!canL(lid, pSizeCost(lid, p)) ? 'disabled' : ''}>Powiększ do ${['', 'średniej', 'dużej'][p.sz + 1]} — ${mL(pSizeCost(lid, p), lid)}</button>` : ''}
      ${!it.length && !plots(L).some(q => q.att && q.att.to === p.id) ? `<button class="btn" data-a="pSell" data-l="${lid}" data-p="${p.id}">Sprzedaj za ${mL(pVal(lid, p), lid)}</button>` : ''}
    </div>${pLayBox(lid, L, p)}
    <div class="mut small" style="margin-top:8px">Poziom = liczba budynków na działce (maks. ${PMAX}). ${['Mała: garaż na dostawczaki, magazyn 300 t.', 'Średnia: farmy, hodowla, las, kopalnie, lekkie przetwórstwo, garaż na ciężarówki, magazyn 3000 t.', 'Duża: wszystko, także fabryki i huty, garaż na TIR-y, magazyn 30 000 t.'][p.sz]}</div></div>`;
}
function setupLayers() {
  const map = LM.map;
  const sty = v2() ? mapSt() : S && S.mapStyle ? S.mapStyle : LM.sty, lt = sty === 'liberty' || sty === 'bright' || sty === 'positron';
  const TX = lt ? '#17202A' : '#eef0f3', HA = lt ? '#FFFFFF' : '#0a0c0f';
  if (sty === 'caros') applyCaros(map); else if (sty === 'szklo') applyCaros(map, CPS);
  // polskie nazwy na podkładzie, gdzie są dostępne
  for (const ly of map.getStyle().layers) {
    if (ly.type !== 'symbol') continue;
    const tf = map.getLayoutProperty(ly.id, 'text-field');
    if (tf && JSON.stringify(tf).includes('name')) try { map.setLayoutProperty(ly.id, 'text-field', ['coalesce', ['get', 'name:pl'], ['get', 'name:latin'], ['get', 'name']]); } catch (e) {}
  }
  map.addSource('xy-pl', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addSource('xy-veh', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  const popR = ['interpolate', ['linear'], ['get', 'p'], 1000, 2.2, 1e4, 3.2, 1e5, 5, 1e6, 8, 1e7, 12];
  for (const [id, lo, hi, minz] of PL_LAYERS) map.addLayer({ id, type: 'circle', source: 'xy-pl', minzoom: minz,
    filter: ['all', ['>=', ['get', 'p'], lo], ['<', ['get', 'p'], hi]],
    paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, ['*', .7, popR], 10, ['*', 1.2, popR], 15, ['*', 1.8, popR]],
      'circle-color': ['case', ['==', ['get', 't'], 'm'], lt ? '#3E6A96' : '#a9bfd6', lt ? '#3F8A4A' : '#86c98a'], 'circle-opacity': .9,
      'circle-stroke-color': lt ? '#FFFFFF' : '#0b131b', 'circle-stroke-width': 1 } });
  map.addLayer({ id: 'xy-veh-l', type: 'line', source: 'xy-veh', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#f5c542', 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 2, 14, 5], 'line-opacity': .75 } });
  map.addSource('xy-vp', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({ id: 'xy-vp-c', type: 'circle', source: 'xy-vp', paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, 4, 14, 9], 'circle-color': ['case', ['==', ['get', 'mv'], 1], '#f5c542', '#9aa4ae'], 'circle-stroke-color': '#0b0e12', 'circle-stroke-width': 2 } });
  map.addLayer({ id: 'xy-vp-s', type: 'symbol', source: 'xy-vp', minzoom: 8, layout: { 'text-field': ['get', 'n'], 'text-size': 11, 'text-offset': [0, 1.4], 'text-font': ['Noto Sans Bold'], 'text-allow-overlap': false },
    paint: { 'text-color': lt ? '#6A4A00' : '#f5d27a', 'text-halo-color': HA, 'text-halo-width': 1.4 } });
  map.addSource('xy-rad', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({ id: 'xy-rad-f', type: 'fill', source: 'xy-rad', paint: { 'fill-color': '#e0823f', 'fill-opacity': .08 } });
  map.addLayer({ id: 'xy-rad-l', type: 'line', source: 'xy-rad', paint: { 'line-color': '#e0823f', 'line-width': 2, 'line-dasharray': [2, 2] } });
  for (const k of ['factory', 'farm', 'tree', 'mine', 'garage']) if (!map.hasImage('ic-' + k)) map.addImage('ic-' + k, iconImg(k), { pixelRatio: 2 });
  map.addSource('xy-plot', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addSource('xy-3d', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({ id: 'xy-plot-f', type: 'fill', source: 'xy-plot', minzoom: 11, paint: { 'fill-color': ['get', 'c'], 'fill-opacity': ['case', ['==', ['get', 'own'], 1], .2, .1] } });
  map.addLayer({ id: 'xy-plot-l', type: 'line', source: 'xy-plot', minzoom: 11, paint: { 'line-color': ['get', 'c'], 'line-width': ['interpolate', ['linear'], ['zoom'], 11, .8, 15, 1.6, 18, 3] } });
  map.addLayer({ id: 'xy-3d-e', type: 'fill-extrusion', source: 'xy-3d', minzoom: 13.5,
    paint: { 'fill-extrusion-color': ['get', 'c'], 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-base': ['get', 'b'], 'fill-extrusion-opacity': .96, 'fill-extrusion-vertical-gradient': true } });
  map.addSource('xy-bld', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({ id: 'xy-bld-c', type: 'circle', source: 'xy-bld', minzoom: 10, maxzoom: 15,
    paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 5, 13, 10, 16, 15], 'circle-color': ['get', 'col'],
      'circle-stroke-color': ['case', ['==', ['get', 'own'], 1], '#ffffff', '#0b131b'], 'circle-stroke-width': 2, 'circle-pitch-alignment': 'viewport' } });
  map.addLayer({ id: 'xy-bld-s', type: 'symbol', source: 'xy-bld', minzoom: 10,
    layout: { 'icon-image': ['get', 'ic'], 'icon-size': ['interpolate', ['linear'], ['zoom'], 10, .28, 13, .5, 16, .75], 'icon-allow-overlap': true,
      'text-field': ['step', ['zoom'], '', 12.5, ['get', 'lb']], 'text-font': ['Noto Sans Regular'], 'text-size': 11, 'text-offset': [0, 1.5], 'text-anchor': 'top', 'text-optional': true },
    paint: { 'text-color': TX, 'text-halo-color': HA, 'text-halo-width': 1.4, 'icon-opacity': ['step', ['zoom'], 1, 15, 0] } });
  // przyjęte kontrakty: zielone punkty (dotknij — wyślij towar)
  map.addSource('xy-ct', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({ id: 'xy-ct-h', type: 'circle', source: 'xy-ct', paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, 9, 12, 16], 'circle-color': '#22C55E', 'circle-opacity': .22, 'circle-stroke-color': '#22C55E', 'circle-stroke-width': 1.5, 'circle-stroke-opacity': .8 } });
  map.addLayer({ id: 'xy-ct-c', type: 'circle', source: 'xy-ct', paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, 5, 12, 8], 'circle-color': '#22C55E', 'circle-stroke-color': '#FFFFFF', 'circle-stroke-width': 2 } });
  map.addLayer({ id: 'xy-ct-t', type: 'symbol', source: 'xy-ct', minzoom: 6.5, layout: { 'text-field': ['get', 't'], 'text-font': ['Noto Sans Bold'], 'text-size': 11.5, 'text-offset': [0, 1.3], 'text-anchor': 'top', 'text-max-width': 12, 'text-optional': true },
    paint: { 'text-color': '#22C55E', 'text-halo-color': HA, 'text-halo-width': 1.6 } });
  // nowy kurs: trasa (rysowana animacją) i punkty do wyboru
  const E = { type: 'FeatureCollection', features: [] }, LL = { 'line-cap': 'round', 'line-join': 'round' }, acc = cssV('--acc'), sec = cssV('--sec');
  map.addSource('xy-dpr', { type: 'geojson', lineMetrics: true, data: E });
  map.addLayer({ id: 'xy-dpr-0', type: 'line', source: 'xy-dpr', filter: ['==', ['get', 'k'], 'l0'], layout: LL, paint: { 'line-color': '#9FB3C8', 'line-opacity': .8, 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 2, 14, 4], 'line-dasharray': [1.2, 1.6] } });
  map.addLayer({ id: 'xy-dpr-b', type: 'line', source: 'xy-dpr', filter: ['==', ['get', 'k'], 'l1'], layout: LL, paint: { 'line-color': '#000', 'line-opacity': .35, 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 6, 14, 14], 'line-blur': 3 } });
  map.addLayer({ id: 'xy-dpr-l', type: 'line', source: 'xy-dpr', filter: ['==', ['get', 'k'], 'l1'], layout: LL, paint: { 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 3.5, 14, 8], 'line-gradient': ['interpolate', ['linear'], ['line-progress'], 0, sec, 1, acc] } });
  map.addLayer({ id: 'xy-dpr-a', type: 'line', source: 'xy-dpr', filter: ['==', ['get', 'k'], 'l1'], layout: LL, paint: { 'line-color': '#FFFFFF', 'line-opacity': 0, 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 1.2, 14, 2.6], 'line-dasharray': DASH[0] } });
  map.addSource('xy-dp', { type: 'geojson', data: E });
  map.addLayer({ id: 'xy-dp-h', type: 'circle', source: 'xy-dp', filter: ['==', ['get', 'on'], 1], paint: { 'circle-radius': 18, 'circle-color': ['get', 'c'], 'circle-opacity': .16, 'circle-stroke-color': ['get', 'c'], 'circle-stroke-width': 1.5, 'circle-stroke-opacity': .7, 'circle-pitch-alignment': 'map' } });
  map.addLayer({ id: 'xy-dp-c', type: 'circle', source: 'xy-dp', paint: { 'circle-radius': ['case', ['==', ['get', 'fx'], 1], 7, ['==', ['get', 'on'], 1], 10, 7.5], 'circle-color': ['get', 'c'], 'circle-stroke-color': '#0B0E12', 'circle-stroke-width': 2.5 } });
  map.addLayer({ id: 'xy-dp-t', type: 'symbol', source: 'xy-dp', layout: { 'text-field': ['get', 't'], 'text-size': 12, 'text-offset': [0, 1.2], 'text-anchor': 'top', 'text-font': ['Noto Sans Bold'], 'text-max-width': 11, 'text-optional': true },
    paint: { 'text-color': TX, 'text-halo-color': HA, 'text-halo-width': 1.6 } });
}
function mountLM(cid, sel) {
  const slot = $('lmapSlot') || (S ? $('world') : null), lm = ensureLM();
  if (!slot) return; if (!lm) { render(true); return; }
  if (lm.el.parentNode !== slot) { slot.appendChild(lm.el); lm.map.resize(); try { lm.map.setPadding(S ? mapPad() : { top: 0, bottom: 0, left: 0, right: 0 }); } catch (e) {} }
  lm.el.classList.toggle('placing', !!(ui.place || ui.placeB));
  const l = LOC[sel];
  if (lm.cid !== cid) {
    lm.cid = cid;
    if (l && l.c === cid) lm.map.jumpTo({ center: [l.lo, l.la], zoom: 10.5, pitch: 50 });
    else { const b = MAPS[cid].box; lm.map.fitBounds([b[0], b[1]], { animate: false }); }
  } else if (ui.flyP) { lm.map.flyTo({ center: [ui.flyP[1], ui.flyP[0]], zoom: 16, pitch: 55, duration: 900 }); ui.flyP = null; }
  else if (ui.flyB) { const t = LOC[ui.flyB]; lm.map.flyTo({ center: [t.lo, t.la], zoom: t.t === 'm' ? 13 : 14.5, pitch: 50, duration: 900 }); ui.flyB = null; }
  else if (ui.flyV) { lm.map.flyTo({ center: [ui.flyV[1], ui.flyV[0]], zoom: 13.5, duration: 900 }); ui.flyV = null; }
  else if (ui.fitB) lm.map.fitBounds(ui.fitB, { padding: 30, maxZoom: 11 });
  else if (ui.panTo && l) lm.map.easeTo({ center: [l.lo, l.la], zoom: Math.max(lm.map.getZoom(), 9.5) });
  ui.panTo = false; ui.fitB = null;
  drawLM();
}
function animVeh() { // pozycje pojazdów co sekundę
  const lm = LM; if (!S || !lm || !lm.ready || !lm.map.getSource('xy-vp') || !lm.el.isConnected) return;
  const t = gNow(), lines = [], pts = [];
  for (const [u, ship] of [...S.veh.map(v => [v, false]), ...S.ships.map(x => [x, true])]) {
    if (!LOC[u.at] && !u.a) continue;
    const [la, lo] = uPos(u, t), mv = u.st !== 'idle';
    pts.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [lo, la] }, properties: { n: uName(u, ship) + (mv && t > u.tD && t < u.tA ? '' : mv ? (t <= u.tD ? ' · załadunek' : ' · rozładunek') : ''), mv: mv ? 1 : 0 } });
    if (mv && u.a) { const r = rtGet(u.rk); if (!r && !RTP[u.rk]) fetchRoute(u.a, u.b, ship);
      lines.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: r ? r.geo : [[u.a[1], u.a[0]], [u.b[1], u.b[0]]] }, properties: {} }); }
  }
  try { lm.map.getSource('xy-veh').setData({ type: 'FeatureCollection', features: lines }); lm.map.getSource('xy-vp').setData({ type: 'FeatureCollection', features: pts }); } catch (e) {}
}
function drawLM() {
  const lm = LM; if (!lm || !lm.ready || !lm.cid) return;
  const map = lm.map, cid = lm.cid;
  if (lm.srcCid !== cid) { // dane kontynentu ładowane raz
    lm.srcCid = cid;
    map.getSource('xy-pl').setData({ type: 'FeatureCollection', features: BYC[cid].map(l => ({ type: 'Feature',
      geometry: { type: 'Point', coordinates: [l.lo, l.la] }, properties: { id: l.id, p: l.pop || (l.t === 'm' ? 1e4 : 1000), t: l.t } })) });
  }
  // Twoje / wybrana / własne miejscowości i pojazdy jako znaczniki z podpisem
  for (const m of lm.mk) m.remove(); lm.mk = [];
  const SS = S || { L: {}, veh: [], color: '#e0823f', hour: 0 };
  const ids = new Set([ui.bl, ...Object.keys(SS.L), ...LOCS.filter(l => l.u || (!S && l.g)).map(l => l.id)]);
  for (const id of ids) {
    const l = LOC[id]; if (!l || l.c !== cid) continue;
    const L = SS.L[id], mine = !!(L && (L.bld.length || L.gar || (L.P && L.P.length))), on = id === ui.bl;
    const d = document.createElement('div'); d.className = 'mk' + (on ? ' on' : '') + (mine ? ' mine' : '');
    d.innerHTML = `<i style="background:${mine ? SS.color : l.g ? '#ff8fe0' : l.u ? '#ffc98a' : l.t === 'm' ? '#a9bfd6' : '#86c98a'};${L && L.port ? 'box-shadow:0 0 0 3px #4aa3ff' : ''}"></i><span>${esc(l.n)}</span>`;
    d.addEventListener('click', ev => {
      ev.stopPropagation(); if (!S) { if (ADM.on) admEdit(id); return; }
      const r = lm.el.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top; // budynek pod znacznikiem ma pierwszeństwo
      const fb = map.getLayer('xy-bld-c') && map.queryRenderedFeatures([[x - 12, y - 12], [x + 12, y + 12]], { layers: ['xy-bld-c'] })[0];
      if (fb) { bldSheet(fb.properties); return; }
      if (!ui.place) act('bl', { l: id, fromMap: '1' });
    });
    lm.mk.push(new maplibregl.Marker({ element: d, anchor: 'bottom', offset: [0, on ? 9 : 7] }).setLngLat([l.lo, l.la]).addTo(map));
  }
  try { map.getSource('xy-ct').setData({ type: 'FeatureCollection', features: (S.ct || []).filter(c => c.st === 'on').map(c => { const f = c.kind === 'p' ? { la: c.la, lo: c.lo } : firmById(c.lid, c.fid); return f && { type: 'Feature', geometry: { type: 'Point', coordinates: [f.lo, f.la] },
    properties: { id: c.id, t: `Kontrakt: ${c.fn} · ${G[c.g].n} ${qty(Math.min(c.per, c.per - ctLeft(c)))}/${qty(c.per)}` } }; }).filter(Boolean) }); } catch (e) {}
  try { map.getSource('xy-bld').setData({ type: 'FeatureCollection', features: bldFeatures() }); const pg = plotGeo(); map.getSource('xy-plot').setData({ type: 'FeatureCollection', features: pg.ground }); map.getSource('xy-3d').setData({ type: 'FeatureCollection', features: pg.ext }); } catch (e) {}
  const pb = ui.placeB, pl = pb && LOC[pb.lid];
  try { map.getSource('xy-rad').setData({ type: 'FeatureCollection', features: pl ? [circleGeo(pl.la, pl.lo, townR(pl))] : [] }); } catch (e) {}
}

const offTxt = lid => { const p = offPart(lid); return `czynsz ${mL(p.rent, lid)} + ${OFF_N} osoby w biurze ${mL(p.staff, lid)} = <b>${mL(p.rent + p.staff, lid)}/dobę</b>`; };
function offBox(lid) { // biuro w państwie: brak → otwórz tutaj; jest gdzie indziej → informacja i przeniesienie
  const l = LOC[lid], o = offOf(l.cc), c = offCost(lid), r = offRent(lid);
  if (o && o.hq) return '';
  if (o && o.lid === lid) return `<div class="lic ok"><div class="grow"><b>🏢 Twoje biuro: ${flag(l.cc)} ${cName(l.cc)}</b><div class="mut small">Działa tutaj. Koszt stały: ${offTxt(lid)}. Dzięki niemu kupujesz działki i budujesz w całym państwie.</div></div></div>`;
  if (o) return `<div class="lic ok"><div class="grow"><b>🏢 Biuro w państwie: ${esc(LOC[o.lid] ? LOC[o.lid].n : '?')}</b><div class="mut small">Możesz tu kupować działki i budować. Przeniesienie biura tutaj: ${mL(c, lid)}, czynsz ${mL(r, lid)}/dobę.</div></div>
    <button class="btn s" data-a="offOpen" data-l="${lid}" ${!canL(lid, c) ? 'disabled' : ''}>Przenieś tutaj</button></div>`;
  return `<div class="lic"><div class="grow"><b>Brak biura: ${flag(l.cc)} ${cName(l.cc)}</b><div class="mut small">Masz licencję, ale żeby kupić działkę i budować, musisz otworzyć biuro w tym państwie — w dowolnej miejscowości (na wsi taniej, w dużym mieście drożej). Jedno biuro wystarczy na całe państwo.</div></div>
    <button class="btn p" data-a="offOpen" data-l="${lid}" ${!canL(lid, c) ? 'disabled' : ''}>🏢 Otwórz biuro tutaj — ${mL(c, lid)}</button>
    <div class="mut small" style="flex-basis:100%">Koszt stały: ${offTxt(lid)}.${!canL(lid, c) ? ` Masz ${fmtC(wal(S, curOf(lid)), curOf(lid))} — wymień w kantorze (Rynek).` : ''}</div></div>`;
}
function ctryList(cid) { // państwa kontynentu: Twoje licencje najpierw, potem wg liczby miejscowości
  const m = {}; for (const l of BYC[cid]) if (l.cc) m[l.cc] = (m[l.cc] || 0) + 1;
  return Object.keys(m).sort((a, b) => (!!S.lic[b] - !!S.lic[a]) || m[b] - m[a]);
}
function regList(cc, cid) { const m = new Map(); for (const l of BYC[cid]) if (l.cc === cc && l.rg >= 0) m.set(l.rg, (m.get(l.rg) || 0) + 1);
  return [...m.keys()].sort((a, b) => REG[a][0].localeCompare(REG[b][0], 'pl')); }
function fitTo(ls) { // pokaż obszar (państwo/region) na mapie
  if (!ls.length) return;
  let a0 = 90, a1 = -90, o0 = 180, o1 = -180;
  for (const l of ls) { a0 = Math.min(a0, l.la); a1 = Math.max(a1, l.la); o0 = Math.min(o0, l.lo); o1 = Math.max(o1, l.lo); }
  ui.fitB = [[o0, a0], [o1, a1]];
  const cid = ls[0].c, m = MAPS[cid], pr = projOf(cid);
  if (pr) { const p0 = pr([o0, a1]), p1 = pr([o1, a0]); const w = Math.max(20, p1[0] - p0[0]), hgt = Math.max(20, p1[1] - p0[1]);
    zoomAt(cid, Math.min(m.w / w, m.h / hgt) * .8, (p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2); }
}
// ----- przyciąganie działki do ulicy: najbliższa droga z mapy (OpenStreetMap), działka bokiem do niej, wjazd od ulicy -----
const RDW = { motorway: 12, trunk: 10, primary: 8, secondary: 7, tertiary: 6, minor: 4.5, service: 3.5, track: 3 }; // pół jezdni z poboczem, m
let RDF = null; // testy: własne źródło dróg
function rdFeats(la, lo, maxM) {
  if (RDF) return RDF(la, lo, maxM); const map = LM && LM.ready && LM.map; if (!map || !map.queryRenderedFeatures || !map.project) return null;
  try { const a = map.project([lo, la]), b = map.project([lo + M2LO(maxM, la), la]), r = clamp(Math.hypot(b.x - a.x, b.y - a.y), 30, 260); return map.queryRenderedFeatures([[a.x - r, a.y - r], [a.x + r, a.y + r]]); } catch (e) { return null; }
}
const rdSegs = f => { const g = f.geometry || {}; return g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : []; };
const RDHIT = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'rail', 'transit']);
const segBox = ([x0, y0], [x1, y1], h) => { let t0 = 0, t1 = 1; const dx = x1 - x0, dy = y1 - y0; // odcinek a kwadrat [-h, h]² (Liang–Barsky)
  for (const [p, q] of [[-dx, x0 + h], [dx, h - x0], [-dy, y0 + h], [dy, h - y0]]) { if (p === 0) { if (q < 0) return false; continue; } const r = q / p; if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; } }
  return true; };
function rdHit(fs, la, lo, s, rot) { // działka (środek, bok, obrót) wchodzi na ulicę albo tory? — klasa drogi albo null
  const c = Math.cos(la * Math.PI / 180), h = s / 2 - 1.5, T = v => rotXY((v[0] - lo) * 111320 * c, -(v[1] - la) * 111320, -(rot || 0));
  for (const f of fs || []) { const pr = f.properties || {}; if (f.sourceLayer !== 'transportation' || !RDHIT.has(pr.class) || pr.brunnel === 'tunnel' || pr.brunnel === 'bridge') continue;
    for (const ln of rdSegs(f)) for (let i = 1; i < ln.length; i++) if (segBox(T(ln[i - 1]), T(ln[i]), h)) return pr.class; }
  return null;
}
const rdHitTxt = k => `Tak ustawiona działka weszłaby na ${k === 'rail' || k === 'transit' ? 'tory' : 'inną ulicę'} — dotknij w innym miejscu przy ulicy albo wyłącz 🧲`;
function roadNear(la, lo, maxM = 160, ext = 0) {
  const fs = rdFeats(la, lo, maxM + ext); if (!fs) return null;
  const c = Math.cos(la * Math.PI / 180), X = v => (v[0] - lo) * 111320 * c, Y = v => -(v[1] - la) * 111320, segs = rdSegs;
  let best = null;
  for (const f of fs) { const pr = f.properties || {}; if (f.sourceLayer !== 'transportation' || !(pr.class in RDW) || pr.brunnel === 'tunnel' || pr.brunnel === 'bridge') continue;
    for (const ln of segs(f)) for (let i = 1; i < ln.length; i++) { const ax = X(ln[i - 1]), ay = Y(ln[i - 1]), dx = X(ln[i]) - ax, dy = Y(ln[i]) - ay, L2 = dx * dx + dy * dy; if (L2 < .25) continue;
      const t = clamp(-(ax * dx + ay * dy) / L2, 0, 1), px = ax + t * dx, py = ay + t * dy, d = Math.hypot(px, py), l = Math.sqrt(L2);
      if (d <= maxM && (!best || d < best.d - .5 || (d < best.d + .5 && RDW[pr.class] > best.w))) best = { d, px, py, ux: dx / l, uy: dy / l, k: pr.class, w: RDW[pr.class], end: t <= 0 || t >= 1 }; } }
  if (!best) return null; best.fs = fs;
  let nd = 10; for (const f of fs) { const pr = f.properties || {}; if (f.sourceLayer !== 'transportation_name' || !pr.name) continue; // nazwa ulicy, jeśli jest na mapie
    for (const ln of segs(f)) for (let i = 1; i < ln.length; i++) { const ax = X(ln[i - 1]) - best.px, ay = Y(ln[i - 1]) - best.py, dx = X(ln[i]) - X(ln[i - 1]), dy = Y(ln[i]) - Y(ln[i - 1]), L2 = dx * dx + dy * dy; if (L2 < .25) continue;
      const t = clamp(-(ax * dx + ay * dy) / L2, 0, 1), d = Math.hypot(ax + t * dx, ay + t * dy); if (d < nd) { nd = d; best.n = pr['name:pl'] || pr.name; } } }
  return best;
}
function snapCalc(la, lo, s, sides, rot0, ext = s) { // gdzie postawić działkę (środek) o boku s, by jeden z boków `sides` stał przy ulicy; obrót najbliższy obecnemu
  const r = sides.length ? roadNear(la, lo, 160, ext * 1.5) : null; if (!r) return null;
  let nx = -r.uy, ny = r.ux; if (r.d > .5 && nx * -r.px + ny * -r.py < 0) { nx = -nx; ny = -ny; } // od ulicy w stronę dotknięcia
  const ang = Math.atan2(-ny, -nx) * 180 / Math.PI; let b = null;
  for (const sd of sides) { const rot = ((Math.round(ang - Math.atan2(SD_V[sd][1], SD_V[sd][0]) * 180 / Math.PI) % 360) + 360) % 360, dr = Math.abs(((rot - rot0) % 360 + 540) % 360 - 180); if (!b || dr < b.dr) b = { sd, rot, dr }; }
  const gap = 7, off = r.w + gap + s / 2, cx = r.px + nx * off, cy = r.py + ny * off, nla = la - M2LA(cy);
  return { la: +nla.toFixed(6), lo: +(lo + M2LO(cx, la)).toFixed(6), rot: b.rot, sd: b.sd, L: Math.round(r.w + gap), n: r.n || '', k: r.k, fs: r.fs };
}
function rdEdge(L, ids) { // środek boku kompleksu stojącego przy ulicy (lon/lat)
  const q = plots(L).find(x => ids.has(x.id) && x.rd); if (!q) return null; const [vx, vy] = SD_V[q.rd.sd], h = pSide(q) / 2, [nx, ny] = rotXY(vx * h, vy * h, q.rot || 0);
  return { x: q.lo + M2LO(nx, q.la), y: q.la - M2LA(ny) };
}
const snapTxt = sn => `🧲 Przy ulicy${sn.n ? ' ' + sn.n : ''} — wjazd od: ${SD_N[sn.sd]}`;
function placeBld(la, lo) { // kupno / przeniesienie działki w klikniętym miejscu
  const p = ui.placeB, l = LOC[p.lid], dk = kmLL(la, lo, l.la, l.lo), R = townR(l);
  const pos = { la: +la.toFixed(6), lo: +lo.toFixed(6) };
  if (p.k === 'plot' || p.k === 'mvp') {
    const L = S.L[p.lid], pl0 = p.k === 'mvp' && plots(L).find(x => x.id == p.id), pl = pl0 && cxMain(L, pl0.id), snap = ui.snap !== false;
    if (pl) { // cały kompleks przesuwa się razem; przy ulicy staje działka z wjazdem (albo ta, którą przenosisz)
      const ids = cxIds(L, pl.id), parts = plots(L).filter(x => ids.has(x.id)), q = parts.find(x => x.wj != null) || pl0, keep = parts.map(x => [x, x.la, x.lo, x.rot]);
      const sn = snap ? snapCalc(pos.la, pos.lo, pSide(q), q.wj != null ? [q.wj] : [0, 1, 2, 3].filter(x => !sdTaken(L, q).has(x)), pl.rot || 0, parts.reduce((a, x) => a + pSide(x), 0)) : null;
      if (sn) { pl.rot = sn.rot; pl.la = pos.la; pl.lo = pos.lo; cxLay(L); pl.la = +(pl.la + sn.la - q.la).toFixed(6); pl.lo = +(pl.lo + sn.lo - q.lo).toFixed(6); } else { pl.la = pos.la; pl.lo = pos.lo; }
      cxLay(L);
      for (const x of parts) { const hk = sn && rdHit(sn.fs, x.la, x.lo, pSide(x), x.rot), er = hk ? rdHitTxt(hk) : spotErr(p.lid, x.la, x.lo, rotS(x), ids); if (er) { for (const [y, a, b, r] of keep) { y.la = a; y.lo = b; y.rot = r; } cxLay(L); toast(sn && !hk ? `${er} (przy ulicy nie ma miejsca — wyłącz 🧲 albo dotknij gdzie indziej)` : er); return; } }
      ui.placeB = null; for (const x of parts) delete x.rd; let wt = '';
      if (sn) { q.rd = { sd: sn.sd, L: sn.L };
        if (q.wj == null) { const c = wjCost(p.lid, q, sn.sd); if (canL(p.lid, c)) { payC(S, curOf(p.lid), c); fin(S, 'dz', -c); q.wj = sn.sd; wt = ` · wjazd ${sn.L} m: ${mL(c, p.lid)}`; } else wt = ' · za mało pieniędzy na wjazd'; } }
      PKV++; toast(sn ? snapTxt(sn) + wt : (ids.size > 1 ? `Kompleks przeniesiony (${ids.size} działki)` : 'Działka przeniesiona') + (snap ? ' — brak ulicy w pobliżu, bez przyciągania' : '')); save(); render(true); return; }
    const s0 = PSZ[p.sz].m, sn = snap ? snapCalc(pos.la, pos.lo, s0, [0, 1, 2, 3], 0) : null; if (sn) { pos.la = sn.la; pos.lo = sn.lo; }
    const hk = sn && rdHit(sn.fs, pos.la, pos.lo, s0, sn.rot); if (hk) { toast(rdHitTxt(hk)); return; }
    const er = spotErr(p.lid, pos.la, pos.lo, sn ? rotS({ sz: p.sz, lv: 1, rot: sn.rot }) : s0, null); if (er) { toast(sn ? `${er} (przy ulicy nie ma miejsca — wyłącz 🧲 albo dotknij gdzie indziej)` : er); return; }
    ui.placeB = null;
    act('plotBuy', { l: p.lid, sz: p.sz, ...pos, ...(sn ? { rot: sn.rot, rsd: sn.sd, rl: sn.L, rn: sn.n } : snap ? { nos: 1 } : {}) });
    return;
  }
  if (dk > R) { toast(`Za daleko od centrum: ${l.n} (max ${String(+R.toFixed(1)).replace('.', ',')} km)`); return; }
  ui.placeB = null;
  if (p.k === 'b') act('build', { l: p.lid, b: p.b, ...pos });
  else if (p.k === 'g') act('garage', { l: p.lid, ...pos });
  else if (p.k === 'mv') { const L = S.L[p.lid]; if (p.id === 'gar') L.gpos = [pos.la, pos.lo]; else { const b = L.bld.find(x => x.id == p.id); if (b) Object.assign(b, pos); } toast('Przeniesiono'); save(); render(true); }
}
// ----- nowy interfejs: Produkcja — moje zakłady w krótkich wierszach, okno zakładu, Buduj osobno -----
const pOver = () => v2() && ui.psub !== 'build' && !(S.tut && S.tut.step < TUT.length) && Object.values(S.L).some(L => L.bld.some(b => B[b.t]));
const pSeg = () => `<div class="seg3 q2"><button class="${ui.psub !== 'build' ? 'on' : ''}" data-a="psub" data-v="">🏭 Moje zakłady</button><button class="${ui.psub === 'build' ? 'on' : ''}" data-a="psub" data-v="build">🏗️ Buduj i działki</button></div>`;
function bStat(lid, b) { // stan zakładu krótko: tekst i kategoria
  const need = staffNeed(b), r = need ? b.wk / need : 1;
  if (b.off) return { t: '⏸ Zatrzymany', c: 'off' };
  if (b.strike) return { t: '✊ Strajk załogi', c: 'bad' };
  if (b.st && /Stoi|Czeka/.test(b.st)) return { t: b.st, c: 'bad' };
  if (r < .9 && !(b.wa > 0)) return { t: `👷 za mało ludzi: ${b.wk}/${need}`, c: 'warn' };
  if (b.st) return { t: b.st, c: /mało/.test(b.st) ? 'warn' : 'ok' };
  return { t: `Pracuje ${Math.round((b.pw || 1) * 100)}%`, c: 'ok' }; }
function bStock(lid, b) { // ile czego jest: wsad (u siebie / na działce / w drodze, na ile godzin) i wyroby
  const L = S.L[lid], d = B[b.t]; if (!L || !d) return null; const inv = b.inv || {};
  const ph = b.off ? 0 : capQ(b.t, b.l) * (1 + .08 * S.perk.prod) * (b.pw || 1) * Math.max(.3, staffF(b));
  const pn = capQ(b.t, b.l) * (1 + .08 * S.perk.prod) * (b.pw || 1), SL = locSt(L, b);
  const ins = Object.entries(d.in || {}).filter(([g]) => G[g]).map(([g, v]) => { const own = inv[g] || 0, here = locQ(L, b, g), tr = trIn(L, b, g), r = v * ph;
    const at = SL.filter(st => (st.inv[g] || 0) > 1e-6).map(st => [st.k === 'b' ? (st.o === b ? 'w zakładzie' : st.n) : st.k === 'm' ? 'w magazynie' : 'na placu', st.inv[g]]);
    return { g, own, here, tr, at, r, h: r > 0 ? (here + tr) / r : Infinity, hb: (here + tr) / (r || v * pn || 1) }; });
  const outs = Object.entries(d.out).filter(([g]) => G[g]).map(([g, v]) => { const here = locQ(L, b, g), ow = SL.find(st => st.o === b), out = ow ? (L.tr || []).filter(x => x.g === g && x.fn === ow.n).reduce((a, x) => a + x.q, 0) : 0;
    const at = SL.filter(st => (st.inv[g] || 0) > 1e-6).map(st => [st.k === 'b' ? (st.o === b ? 'w zakładzie' : st.n) : st.k === 'm' ? 'w magazynie' : 'na placu', st.inv[g]]);
    const sc = SL.reduce((a, st) => a + (st.cap || 0), 0);
    return { g, own: inv[g] || 0, here, at, all: invOf(L, g), out, sc, r: v * ph * locF(S, lid, d, g) }; });
  return { ins, outs, w: invW(inv), cap: capB(b) }; }
const hLv = h => h < .75 ? 'lo' : h < 2 ? 'md' : '';
const hTxt = h => !isFinite(h) ? '' : h < 1 ? `${Math.max(0, Math.round(h * 60))} min` : h < 48 ? `${(Math.round(h * 10) / 10).toString().replace('.', ',')} h` : `${Math.round(h / 24)} dni`;
function bStkHtml(lid, b) { // sekcja „Zapasy” w karcie zakładu
  const k = bStock(lid, b); if (!k || (!k.ins.length && !k.outs.length)) return '';
  const pc = Math.min(100, k.w / k.cap * 100);
  const row = (g, q, cap, bar, cls, sub) => `<div class="sk ${cls}"><i>${gIc(g)}</i><b>${G[g].n}</b><span class="q">${qty(q)}${cap ? `<em> / ${qty(cap)}</em>` : ''} ${G[g].u}</span>
    <span class="skB"><i style="width:${Math.max(0, Math.min(100, bar * 100))}%"></i></span>${sub ? `<small>${sub}</small>` : ''}</div>`;
  let h = `<div class="bStk"><div class="bStkH"><b>📦 Zapasy</b><span>skład zakładu ${qty(k.w)} / ${qty(k.cap)} t (${Math.round(pc)}%)</span></div>`;
  if (k.ins.length) h += `<div class="skG">Wsad <span>dostępne na działce · pasek: zapas na 24 h</span></div>` + k.ins.map(x => row(x.g, x.here, 0, x.hb / 24, hLv(x.h),
    [x.r > 0 ? (x.h < 1e-3 ? '<span class="neg">brak — produkcja stoi</span>' : `starczy na ${hTxt(x.h)}`) : '', x.r > 0 ? `zużycie ${uq(x.r, x.g)}/h` : '',
     x.at.length > 1 || (x.at[0] && x.at[0][0] !== 'w zakładzie') ? x.at.map(([n, q]) => `${n} ${uq(q, x.g)}`).join(', ') : '', x.tr > 1e-6 ? `🚜 w drodze ${uq(x.tr, x.g)}` : ''].filter(Boolean).join(' · '))).join('');
  if (k.outs.length) h += `<div class="skG">Wyrób <span>na działce, na bieżąco · pasek: zajęte miejsce</span></div>` + k.outs.map(x => row(x.g, x.here, 0, x.sc > 0 ? x.here * G[x.g].w / x.sc : 0, '',
    [x.r > 0 ? `+${uq(x.r, x.g)}/h` : '', x.at.length > 1 || (x.at[0] && x.at[0][0] !== 'w zakładzie') ? x.at.map(([n, q]) => `${n} ${uq(q, x.g)}`).join(', ') : '',
     x.out > 1e-6 ? `🚜 wiezie na inną działkę ${uq(x.out, x.g)}` : '', x.all - x.here > 1e-6 ? `razem w ${esc(LOC[lid].n)}: ${uq(x.all, x.g)}` : ''].filter(Boolean).join(' · '))).join('');
  return h + '</div>'; }
function bSkLine(lid, b) { // krótko w wierszu: wsad (kolor = na ile starczy) → wyroby
  const k = bStock(lid, b); if (!k) return '';
  const i = k.ins.map(x => `<span class="${hLv(x.h)}">${G[x.g].n} <b>${qty(x.here)}</b></span>`).join(' · '), o = k.outs.map(x => `${G[x.g].n} <b>${qty(x.here)}</b> ${G[x.g].u}`).join(' · ');
  return `<span class="bSkL">${i ? i + ' → ' : '📦 '}${o}</span>`; }
function bRow(lid, b) {
  const d = B[b.t], st = bStat(lid, b), u = unitEcon(lid, b) || [], mg = mainG(b.t), e = b.ek, rate = e && e.h > .5 && e.o[mg] ? e.o[mg] / e.h : 0, ph = u.reduce((a, x) => a + x.prof * x.rate, 0);
  return `<button class="bRow ${st.c}" data-a="bOpen" data-l="${lid}" data-id="${b.id}"><span class="vI">${(DEP.find(x => x.id === d.d) || { i: '🏭' }).i}</span><span class="vT"><span class="vN"><b>${d.n}</b><em>poz. ${b.l} · ${esc(LOC[lid].n)}</em></span>
    <small>${st.c === 'ok' ? esc(st.t) : `<span class="${st.c === 'bad' ? 'neg' : 'warnT'}">${esc(st.t)}</span>`}${rate > 1e-6 && G[mg] ? ` · ${uq(rate, mg)} ${G[mg].n.toLowerCase()}/h` : ''}</small>${bSkLine(lid, b)}</span>
    <span class="vE">${ph ? `<b class="${ph >= 0 ? 'pos' : 'neg'}">${ph >= 0 ? '+' : '−'}${mH(Math.abs(ph))}/h</b>` : ''}<i>›</i></span></button>`; }
function vProd2() {
  const locs = Object.keys(S.L).filter(l => S.L[l].bld.some(b => B[b.t])).sort((a, b) => S.L[b].bld.length - S.L[a].bld.length), fl0 = locs.includes(ui.pfl) ? ui.pfl : '';
  const all = []; for (const lid of locs) if (!fl0 || lid === fl0) for (const b of S.L[lid].bld) if (B[b.t]) all.push([lid, b]);
  const st = all.map(([lid, b]) => bStat(lid, b).c), bad = st.filter(c => c === 'bad' || c === 'warn').length, off = st.filter(c => c === 'off').length;
  const ph = all.reduce((a, [lid, b]) => a + (unitEcon(lid, b) || []).reduce((x, y) => x + y.prof * y.rate, 0), 0);
  let h = `<div class="vSum"><div><b>${all.length}</b><span>zakładów</span></div><div><b class="pos">${all.length - bad - off}</b><span>pracuje</span></div>${bad ? `<div><b class="neg">${bad}</b><span>problem</span></div>` : ''}${off ? `<div><b>${off}</b><span>zatrzym.</span></div>` : ''}<div><b class="${ph >= 0 ? 'pos' : 'neg'}">${ph >= 0 ? '+' : '−'}${mH(Math.abs(ph))}</b><span>zysk / h</span></div></div>`;
  if (locs.length > 1) h += `<div class="chips vGar"><button class="${!fl0 ? 'on' : ''}" data-a="pfl" data-v="">Wszystkie</button>${locs.map(l => `<button class="${fl0 === l ? 'on' : ''}" data-a="pfl" data-v="${l}">${esc(LOC[l].n)} <small>${S.L[l].bld.length}</small></button>`).join('')}</div>`;
  const P = all.filter(([lid, b]) => ['bad', 'warn'].includes(bStat(lid, b).c)), O = all.filter(x => !P.includes(x));
  if (P.length) h += `<div class="vSec warn"><div class="vSecH">⚠ Wymagają uwagi<span>${P.length}</span></div>${P.map(([lid, b]) => bRow(lid, b)).join('')}</div>`;
  const byL = {}; for (const x of O) (byL[x[0]] = byL[x[0]] || []).push(x);
  for (const lid of Object.keys(byL)) h += `<div class="vSec"><div class="vSecH">${esc(LOC[lid].n)}<span>${byL[lid].length}</span><button class="lnk" data-a="bGo" data-l="${lid}">działki i budowa ›</button></div>${byL[lid].map(([l, b]) => bRow(l, b)).join('')}</div>`;
  h += `<button class="btn p" style="width:100%;margin-top:6px" data-a="psub" data-v="build">🏗️ Zbuduj nowy zakład</button>`;
  return h; }
function bSheetHtml() { const [lid, id] = ui.bsh || [], L = S.L[lid], b = L && L.bld.find(x => x.id == id); if (!b) return '';
  return `<div class="sheet bshS"><div class="row" style="margin-bottom:8px"><span class="grow mut small">Zakład · ${esc(LOC[lid].n)}</span><button class="btn s" data-a="close">Zamknij</button></div>${bCardHtml(lid, b)}</div>`; }
function bshRef() { if (ui.bsh) { const m = $('modal'), sh = m.querySelector('.bshS'); if (m.hidden || !sh) ui.bsh = null; else { const x = bSheetHtml(); if (!x) { m.hidden = true; ui.bsh = null; } else if (x !== ui.bshH) { morph(m, x); ui.bshH = x; } } } }
function bSheet(lid, id) { ui.bsh = [lid, id]; const m = $('modal'); m.hidden = false; ui.bshH = bSheetHtml(); m.innerHTML = ui.bshH; if (!ui.bshH) { m.hidden = true; ui.bsh = null; } }
function bCardHtml(lid, b) { // pełna karta zakładu (Produkcja i okno zakładu)
    const d = B[b.t], k = capQ(b.t, b.l) * (1 + .08 * S.perk.prod), uc = upCost(b), mg = mainG(b.t);
    return `<div class="card"><div class="row"><div class="grow"><span class="tier t${d.t}">${TIER[d.t]}</span><span class="bname">${d.n}</span> <span class="mut">poz. ${b.l}/${LVMAX}</span></div></div>
      <div class="lvbar"><i style="width:${b.l / LVMAX * 100}%"></i></div>
      <div class="flow">${flowTxt(d, k * (b.pw || 1), lid)}</div>${b.st ? `<div class="warn">${esc(b.st)}</div>` : ''}${bStkHtml(lid, b)}${trBox(lid, b)}${zLine(lid, b)}
      ${(() => { wkFix(b, lid); const need = staffNeed(b), r = b.wk / need; return `<button class="wkLine ${b.strike ? 'strike' : r < .98 ? 'low' : ''}" data-a="wkOpen" data-l="${lid}" data-id="${b.id}"><span>👷 <b>${b.wk.toLocaleString('pl-PL')}</b>${b.wa ? `+🏢${b.wa}` : ''}/${need.toLocaleString('pl-PL')}</span><span>${mIc(b.wm)} ${Math.round(b.wm)}%</span><span>${mL(b.ww, lid)}/h</span><span class="grow"></span><span class="go">${b.strike ? '✊ strajk' : b.wk < wkTgt(b) ? '🔎 rekrutacja ›' : 'Załoga ›'}</span></button>`; })()}
      <div class="pwrow"><span class="mut small">Moc</span><div class="seg4">${PWS.map(v => `<button class="${(b.pw || 1) === v ? 'on' : ''}" data-a="bPw" data-l="${lid}" data-id="${b.id}" data-v="${v}">${v * 100}%</button>`).join('')}</div>
        <button class="toggle ${b.auto !== false ? 'on' : ''}" data-a="bAuto" data-l="${lid}" data-id="${b.id}" title="Zwalnia, gdy towar nie schodzi">${b.auto !== false ? '✓ ' : ''}Pod zbyt</button></div>
      <div class="btns">${b.l < LVMAX ? `<button class="btn s g" data-a="up" data-l="${lid}" data-id="${b.id}" ${!canL(lid, uc) ? 'disabled' : ''}>Ulepsz do ${uq(capQ(b.t, b.l + 1), mg)}/h — ${mL(uc, lid)}</button>` : '<span class="pos small" style="align-self:center">Maksymalny poziom</span>'}
      <button class="btn s ${b.off ? 'p' : ''}" data-a="bOff" data-l="${lid}" data-id="${b.id}">${b.off ? '▶ Wznów' : '⏸ Zatrzymaj'}</button>
      ${d.in && USER && DB ? `<button class="btn s" data-a="ordOpen" data-l="${lid}" data-id="${b.id}">👤 Skup od graczy</button>` : ''}
      ${b.p ? `<button class="btn s" data-a="pInfo" data-l="${lid}" data-p="${b.p}">Działka</button>` : ''}
      <button class="btn s" data-a="demo" data-l="${lid}" data-id="${b.id}">Sprzedaj za ${mL(bldValue(b), lid)}</button></div></div>`;
}
// ----- nowy interfejs: Buduj i działki — miejscowość, działki z miejscami, zakłady z gotowym przyciskiem -----
const PUSE = ['garaż, magazyn', 'farmy, kopalnie, lekkie', 'fabryki, huty, wszystko'];
const depOf = t => DEP.find(x => x.id === B[t].d) || { i: '🏭', n: '' };
function pRow2(lid, L, p) { // działka: nagłówek → okno działki, miejsca jako kafelki (zajęte / wolne / +poziom)
  const it = pItems(L, p), fr = pFree(L, p), cx = p.att || plots(L).some(q => q.att && q.att.to === p.id);
  const sl = it.map(x => x === 'gar' ? `<button class="pSl" data-a="pInfo" data-l="${lid}" data-p="${p.id}"><i>🚚</i>Garaż <small>poz. ${p.g}</small></button>`
    : x === 'mag' ? `<button class="pSl" data-a="pInfo" data-l="${lid}" data-p="${p.id}"><i>📦</i>Magazyn <small>${qty(invW(p.inv || {}))}/${qty(magCapP(p))} t</small></button>`
    : x === 'park' ? `<button class="pSl" data-a="pInfo" data-l="${lid}" data-p="${p.id}"><i>🅿️</i>Parking <small>${pkCap(p)} miejsc</small></button>`
    : (() => { const st = bStat(lid, x); return `<button class="pSl ${st.c}" data-a="bOpen" data-l="${lid}" data-id="${x.id}"><i>${depOf(x.t).i}</i>${esc(B[x.t].n)} <small>poz. ${x.l}${st.c === 'ok' ? '' : ' · ' + esc(st.t)}</small></button>`; })());
  for (let i = 0; i < fr; i++) sl.push(`<button class="pSl fr" data-a="pBuild" data-l="${lid}" data-p="${p.id}"><i>＋</i>Wolne miejsce <small>zbuduj tutaj</small></button>`);
  if (p.lv < PMAX) sl.push(`<button class="pSl lv" data-a="pLv" data-l="${lid}" data-p="${p.id}" ${!canL(lid, pLvCost(lid, p)) ? 'disabled' : ''}><i>⤴</i>Poziom ${p.lv + 1} <small>+1 miejsce · ${mL(pLvCost(lid, p), lid)}</small></button>`);
  const add = fr > 0 ? [!p.mg ? `<button class="btn s g" data-a="pMag" data-l="${lid}" data-p="${p.id}" ${!canL(lid, MAGC[p.sz]) ? 'disabled' : ''}>📦 Magazyn ${qty(MAGB[p.sz])} t · ${mL(MAGC[p.sz], lid)}</button>` : '',
    !p.g ? `<button class="btn s g" data-a="pGar" data-l="${lid}" data-p="${p.id}" ${!canL(lid, garCost(p)) ? 'disabled' : ''}>🚚 Garaż · ${mL(garCost(p), lid)}</button>` : ''].join('') : '';
  return `<div class="pR2 ${ui.plot == p.id ? 'on' : ''}"><button class="pHd" data-a="pInfo" data-l="${lid}" data-p="${p.id}"><span class="psz s${p.sz}"></span><span class="vT"><span class="vN"><b>${pName(p)}</b><em>poz. ${p.lv}/${PMAX}${cx ? ' · 🔗 kompleks' : ''}</em></span>
      <small>${fr > 0 ? `<span class="pos">wolne: ${fr}</span>` : 'pełna'} · zajęte ${it.length}/${p.lv} · ${['do 25 m', '60 m', '150 m'][p.sz]}</small></span><span class="vE"><i>›</i></span></button>
    <div class="pSls">${sl.join('')}</div>${add ? `<div class="pAdd">${add}</div>` : ''}</div>`; }
function nbFix(lid, L, ids, op) { // jak zrobić miejsce na zakłady z listy: podnieś działkę albo kup nową
  if (!op) return ''; const rs = [...new Set(ids.filter(id => !pickPlot(L, id, ui.plot)).map(REQ))].sort(); if (!rs.length) return '';
  const lim = PLIM[LOC[lid].t], seen = new Set(), bt = [];
  for (const r of rs) {
    const up = plots(L).filter(p => p.sz >= r && p.lv < PMAX).sort((a, b) => a.sz - b.sz)[0];
    if (up && !seen.has('u' + up.id)) { seen.add('u' + up.id); bt.push(`<button class="btn s g" data-a="pLv" data-l="${lid}" data-p="${up.id}" ${!canL(lid, pLvCost(lid, up)) ? 'disabled' : ''}>⤴ ${pName(up)}: poziom ${up.lv + 1} (+1 miejsce) · ${mL(pLvCost(lid, up), lid)}</button>`); }
    if (!seen.has('b' + r) && pCount(L, r) < lim[r]) { seen.add('b' + r); const c = plotCost(lid, r); bt.push(`<button class="btn s" data-a="${lmapOn() ? 'plotPick' : 'plotBuy'}" data-l="${lid}" data-sz="${r}" ${!canL(lid, c) ? 'disabled' : ''}>＋ Kup ${PSZ[r].n.toLowerCase()} działkę · ${mL(c, lid)}</button>`); }
  }
  const all = ids.every(id => !pickPlot(L, id, ui.plot));
  return `<div class="nbFix"><b>${all ? 'Nie masz miejsca na te zakłady' : 'Na część zakładów brakuje miejsca'}</b><span class="mut small">${bt.length ? 'Zrób miejsce:' : 'Limit działek tutaj — wybierz inną miejscowość.'}</span>${bt.length ? `<div class="btns">${bt.join('')}</div>` : ''}</div>`; }
function nbRow(lid, L, id, d, t, op, qt) { // zakład do zbudowania: od razu przycisk, który prowadzi do celu
  const cost = d.cost, bon = d.in ? t.fac : t.raw, r = REQ(id), tp = pickPlot(L, id, ui.plot), l = LOC[lid], lim = PLIM[l.t];
  const rb = !d.in ? Object.keys(d.out).map(g => resF(S, lid, g)).reduce((a, b) => Math.max(a, b), 0) : 1, tot = bon * rb;
  let btn, why = '';
  if (!op) { btn = `<button class="btn s" disabled>${hasLic(lid) ? 'brak biura' : 'brak licencji'}</button>`; }
  else if (tp) { btn = `<button class="btn s p" data-a="build" data-l="${lid}" data-b="${id}" data-p="${tp.id}" ${!canL(lid, cost) ? 'disabled' : ''}>Zbuduj · ${mL(cost, lid)}</button>`;
    why = plots(L).filter(p => p.sz >= r && pFree(L, p) > 0).length > 1 || ui.plot ? `stanie na: ${pName(tp).toLowerCase()}` : ''; if (!canL(lid, cost)) why = '<span class="neg">brakuje pieniędzy</span>'; }
  else { btn = `<button class="btn s" disabled>${mL(cost, lid)}</button>`;
    why = qt ? '' : `<span class="warnT">${plots(L).some(p => p.sz >= r) ? 'brak wolnego miejsca' : `potrzebna ${PSZ[r].n.toLowerCase()} działka${r < 2 ? ' lub większa' : ''}`}</span>`; }
  return `<div class="nbR"><div class="nbT"><span class="tier t${d.t}">${TIER[d.t]}</span><b>${d.n}</b>${Math.abs(tot - 1) > .005 ? `<span class="${tot > 1 ? 'pos' : 'neg'} small">${tot > 1 ? '+' : '−'}${Math.round(Math.abs(tot - 1) * 100)}%</span>` : ''}</div>
    <div class="flow">${flowTxt(d, capQ(id, 1) * (1 + .08 * S.perk.prod), lid)}</div>
    <div class="nbF"><span class="mut small grow"><span class="psz s${r}"></span> ${PSZ[r].n.toLowerCase()}${r < 2 ? '+' : ''} · do ${uq(d.c[1], mainG(id))}/h${why ? `<br>${why}` : ''}</span>${btn}</div></div>`; }
function vBuild2(cid, lid, finder) {
  const l = LOC[lid], t = TYPE[l.t], L = S.L[lid] || newLoc(), lic = hasLic(lid), op = canOp(lid), lim = PLIM[l.t], P = plots(L);
  const bk = [...new Set([...Object.keys(cRes(l.cc)), ...Object.keys(rRes(l.rg))])].filter(g => G[g]).map(g => [g, resF(S, lid, g)]).filter(x => Math.abs(x[1] - 1) > .005).sort((a, b) => b[1] - a[1]);
  let h = '';
  if (ui.bFind) h += `<div class="card bFind"><div class="row" style="margin-bottom:8px"><b class="grow">Wybierz miejscowość</b><button class="btn s" data-a="bFind">Gotowe</button></div>${finder}${lmapOn() ? '<div class="mut small" style="margin-top:6px">Możesz też dotknąć miejscowości na mapie.</div>' : ''}</div>`;
  else { const mine = [...new Set([lid, ...Object.keys(S.L).filter(x => LOC[x] && (S.L[x].bld.length || plots(S.L[x]).length))])].map(x => LOC[x]);
    if (mine.length > 1) h += `<div class="vSecH">Twoje miejscowości</div>${locChips(mine, lid, 'bl')}`; }
  h += `<div class="card bLoc"><div class="row"><div class="grow">${tag(l)}${l.port ? ' <span class="ltag p">Wybrzeże</span>' : ''}${l.u ? ' <span class="ltag u">Twoja osada</span>' : ''}${rName(l) ? ` <span class="mut small">${esc(rName(l))}</span>` : ''}
      <div class="mut small" style="margin-top:4px">${t.d}</div></div>${ui.bFind ? '' : '<button class="btn s" data-a="bFind">🔎 Zmień</button>'}</div>
    ${bk.length ? `<div class="bBon">${bk.slice(0, 8).map(([g, f]) => `<span class="${f > 1 ? 'up' : 'dn'}">${G[g].n} ${f > 1 ? '+' : '−'}${Math.round(Math.abs(f - 1) * 100)}%</span>`).join('')}</div>` : ''}
    <div class="mut small">Podatek od sprzedaży ${Math.round(taxOf(lid) * 100)}%${EU.has(l.cc) ? ' · UE, bez cła' : ''} · płacisz w ${curOf(lid)} (masz ${fmtC(wal(S, curOf(lid)), curOf(lid))})</div>
    ${l.port ? `<div class="row" style="margin-top:6px"><div class="grow small">⚓ Port: ${L.port ? '<b class="pos">czynny</b>' : '<span class="mut">brak</span>'}</div>${L.port ? '' : `<button class="btn s p" data-a="port" data-l="${lid}" ${!canL(lid, PORT_COST) || !op ? 'disabled' : ''}>Zbuduj port · ${mL(PORT_COST, lid)}</button>`}</div>` : ''}</div>`;
  h += lic ? offBox(lid) : `<div class="lic"><div class="grow"><b>Brak licencji: ${flag(l.cc)} ${cName(l.cc)}</b><div class="mut small">Państwo ${TIERS[tierOf(l.cc)].n} — bez licencji nic tu nie zbudujesz.</div></div>
      <button class="btn p" data-a="lic" data-cc="${l.cc}" ${!canC(S, curOfCC(l.cc), licCost(l.cc)) ? 'disabled' : ''}>Kup licencję — ${mC(licCost(l.cc), curOfCC(l.cc))}</button>
      ${!canC(S, curOfCC(l.cc), licCost(l.cc)) ? `<div class="mut small" style="flex-basis:100%">Płacisz w walucie: ${curName(curOfCC(l.cc))}. Masz ${fmtC(wal(S, curOfCC(l.cc)), curOfCC(l.cc))} — wymień w kantorze (Rynek).</div>` : ''}</div>`;
  const frT = P.reduce((a, p) => a + Math.max(0, pFree(L, p)), 0);
  h += `<div class="vSecH">Twoje działki tutaj<span>${P.length}</span>${P.length ? `<em class="grow">${frT ? `wolne miejsca: ${frT}` : 'wszystkie pełne'}</em>` : ''}</div>`;
  h += P.length ? P.map(p => pRow2(lid, L, p)).join('') : `<div class="card mut small" style="margin:0 0 6px">Nie masz tu jeszcze działki. Kup ją niżej — na działce stawiasz zakłady, magazyn i garaż.</div>`;
  h += `<div class="vSecH">Kup działkę${lmapOn() ? '<em class="grow">potem dotknij mapy</em>' : ''}</div><div class="pbuy pb2">${PSZ.map((z, sz) => { const n = pCount(L, sz), c = plotCost(lid, sz), full = n >= lim[sz];
    return `<button class="btn s ${sz === 1 && !P.length ? 'p' : ''}" data-a="${lmapOn() ? 'plotPick' : 'plotBuy'}" data-l="${lid}" data-sz="${sz}" ${!op || full || !canL(lid, c) ? 'disabled' : ''}><span class="psz s${sz}"></span><b>${z.n}</b><small class="u">${PUSE[sz]}</small><small>${full ? 'limit' : mL(c, lid)} · ${n}/${lim[sz]}</small></button>`; }).join('')}</div>`;
  const dep = DEP.find(x => x.id === ui.dep), selP = P.find(p => p.id == ui.plot);
  h += `<div class="deph nbH"><div class="vSecH grow" style="margin:0">🏗️ Zbuduj zakład</div>
    <div class="depbtns"><button class="btn s b" data-a="recipes">☰ Przepisy</button><button class="btn s b" data-a="priceMap">🗺 Ceny</button></div></div>
    ${selP && P.length > 1 && pFree(L, selP) > 0 ? `<div class="nbOn"><span class="psz s${selP.sz}"></span><span class="grow">Budujesz na: <b>${pName(selP).toLowerCase()}</b> · wolne ${Math.max(0, pFree(L, selP))}</span><button class="lnk" data-a="pSel" data-l="${lid}" data-p="${selP.id}">dowolna ✕</button></div>` : ''}`;
  if (!dep) return h + `<div class="deps">${DEP.map(x => { const n = L.bld.filter(b => B[b.t] && B[b.t].d === x.id).length, k = Object.values(B).filter(d => d.d === x.id).length;
      return `<button class="depc" data-a="dep" data-v="${x.id}"><span class="depi">${x.i}</span><b>${x.n}</b><span class="mut small">${k} zakład${k > 4 ? 'ów' : k > 1 ? 'y' : ''}${n ? ` · masz tu ${n}` : ''}</span><span class="depgo">›</span></button>`; }).join('')}</div>`;
  h += `<button class="nbBack" data-a="dep" data-v=""><i>‹</i><span>${dep.i} <b>${dep.n}</b></span><small>wszystkie działy</small></button>`;
  const ls = Object.entries(B).filter(([, d]) => d.d === dep.id);
  h += nbFix(lid, L, ls.map(x => x[0]), op);
  const qt = op && ls.every(([id]) => !pickPlot(L, id, ui.plot)) && new Set(ls.map(([id]) => REQ(id))).size === 1;
  for (const [id, d] of ls) h += nbRow(lid, L, id, d, t, op, qt);
  return h; }
function vBudowa() {
  if (pOver()) return pSeg() + vProd2();
  if (v2()) ui.psub = 'build'; // w Budowie zostaje, aż wybierzesz „Moje zakłady”
  const cid = ui.bc, c = CN[cid];
  let h = (v2() && Object.values(S.L).some(L => L.bld.length) ? pSeg() : '') + (v2() ? '' : contChips(cid));
  if (!LOC[ui.bl] || LOC[ui.bl].c !== cid) ui.bl = Object.keys(S.L).find(l => LOC[l] && LOC[l].c === cid) || CAP[cid];
  const lid = ui.bl, l = LOC[lid], t = TYPE[l.t], L = S.L[lid] || newLoc(), lic = hasLic(lid), op = canOp(lid), lim = PLIM[l.t];
  const cl = ctryList(cid), rl = regList(l.cc, cid);
  const fnd = `<div class="grid2 ctry"><div><label class="f">Państwo</label><select data-in="bcc">${cl.map(cc => `<option value="${cc}" ${cc === l.cc ? 'selected' : ''}>${flag(cc)} ${cName(cc)}${S.lic[cc] ? ' ✓' : ''}</option>`).join('')}</select></div>
    <div><label class="f">Region</label><select data-in="brg"><option value="">— cały kraj —</option>${rl.map(r => `<option value="${r}" ${r === l.rg && ui.rgSel ? 'selected' : ''}>${esc(REG[r][0])}</option>`).join('')}</select></div></div>`;
  if (!v2()) h += fnd;
  const nC = BYC[cid].length;
  const bars = (ui.place ? `<div class="placebar"><span class="grow">${isAdmin() ? 'ADMIN: dotknij mapy — miejscowość pojawi się u wszystkich graczy.' : 'Dotknij mapy w miejscu, gdzie ma powstać nowa miejscowość.'}</span><button class="btn s" data-a="placeOff">Anuluj</button></div>` : '')
    + (ui.placeB ? `<div class="placebar${ui.placeB.k === 'plot' || ui.placeB.k === 'mvp' ? ' pbW' : ''}"><span class="grow">Dotknij mapy w obrębie <b>${esc(LOC[ui.placeB.lid].n)}</b> (pomarańczowy okrąg): <b>${ui.placeB.k === 'mvp' ? 'nowe miejsce działki' : ui.placeB.k === 'plot' ? PSZ[ui.placeB.sz].n.toLowerCase() + ' działka' : 'nowe miejsce'}</b></span>
        ${ui.placeB.k === 'plot' || ui.placeB.k === 'mvp' ? `<button class="btn s snapB ${ui.snap === false ? '' : 'on'}" data-a="snapT" title="Przyciąganie do ulicy">🧲 ${ui.snap === false ? 'Wolno' : 'Do ulicy'}</button>` : ''}${ui.placeB.k === 'plot' ? '<button class="btn s" data-a="pbAuto">Losowo</button>' : ''}<button class="btn s" data-a="pbOff">Anuluj</button></div>
        ${(ui.placeB.k === 'plot' || ui.placeB.k === 'mvp') && ui.snap !== false ? '<div class="mut small snapH">Dotknij blisko ulicy — działka sama ustawi się bokiem do niej i dostanie wjazd. Przybliż mapę, żeby ulice były widoczne.</div>' : ''}` : '')
  ;
  const srch = `<div class="lsearch"><input id="locQ" data-q="1" type="search" placeholder="Szukaj wśród ${nC.toLocaleString('pl-PL')} miejscowości…" value="${esc(ui.locQ || '')}" autocomplete="off">
       </div><div id="locRes">${locRes(cid, lid)}</div>`;
  if (v2()) return h + bars + vBuild2(cid, lid, contChips(cid) + fnd + (lmapOn() ? '' : locMap(cid, lid)) + srch);
  h += bars + (lmapOn() ? '' : locMap(cid, lid)) + srch;
  h += `<div class="card"><div class="row"><div class="grow"><span class="bname">${esc(l.n)}</span> ${tag(l)}${l.port ? ' <span class="ltag p">Wybrzeże</span>' : ''}${l.u ? ' <span class="ltag u">Twoja osada</span>' : ''}${l.g ? ' <span class="ltag g">Nowa</span>' : ''}${(offOf(l.cc) || {}).lid === lid ? ` <span class="ltag o">🏢 ${offOf(l.cc).hq ? 'Siedziba' : 'Twoje biuro'}</span>` : ''}
      <div class="flow">${flag(l.cc)} ${cName(l.cc)}${rName(l) ? ' · ' + esc(rName(l)) : ''}${l.pop ? ` · ${popTxt(l.pop)} mieszk.` : ''}</div>
      <div class="flow">${t.d}</div>
      <div class="flow">Bonusy: państwo ${bonList(cRes(l.cc))} · region ${bonList(rRes(l.rg))}</div>
      <div class="flow">Podatek od sprzedaży ${Math.round(taxOf(lid) * 100)}%${EU.has(l.cc) ? ' · UE (bez cła)' : ''} · waluta: <b>${curOf(lid)}</b> (masz ${fmtC(wal(S, curOf(lid)), curOf(lid))})</div></div></div>
    ${lic ? offBox(lid) : `<div class="lic"><div class="grow"><b>Brak licencji: ${flag(l.cc)} ${cName(l.cc)}</b><div class="mut small">Państwo ${TIERS[tierOf(l.cc)].n} — bez licencji nie zbudujesz tu nic.</div></div>
      <button class="btn p" data-a="lic" data-cc="${l.cc}" ${!canC(S, curOfCC(l.cc), licCost(l.cc)) ? 'disabled' : ''}>Kup licencję — ${mC(licCost(l.cc), curOfCC(l.cc))}</button>
      ${!canC(S, curOfCC(l.cc), licCost(l.cc)) ? `<div class="mut small" style="flex-basis:100%">Płacisz w walucie: ${curName(curOfCC(l.cc))}. Masz ${fmtC(wal(S, curOfCC(l.cc)), curOfCC(l.cc))} — wymień w kantorze (Rynek).</div>` : ''}</div>`}
    <div class="plots"><div class="row"><b class="grow">Twoje działki tutaj (${plots(L).length})</b></div>
    ${plots(L).map(p => { const it = pItems(L, p), fr = pFree(L, p);
      return `<div class="prow ${ui.plot == p.id ? 'on' : ''}"><button class="pmain" data-a="pSel" data-l="${lid}" data-p="${p.id}"><span class="psz s${p.sz}"></span>
        <span class="grow"><b>${pName(p)}</b> <span class="mut small">poz. ${p.lv} · ${it.length}/${p.lv}</span>${p.att || plots(L).some(q => q.att && q.att.to === p.id) ? ' <span class="ltag o">🔗 kompleks</span>' : ''}<div class="mut small">${it.length ? it.map(x => x === 'gar' ? 'Garaż' : x === 'mag' ? 'Magazyn' : x === 'park' ? `Parking ${pkCap(p)}` : B[x.t].n).join(', ') : 'pusta'}</div></span></button>
        <div class="pbtn">${fr > 0 && !p.mg ? `<button class="btn s g" data-a="pMag" data-l="${lid}" data-p="${p.id}" ${!canL(lid, MAGC[p.sz]) ? 'disabled' : ''}>+ Magazyn · ${mL(MAGC[p.sz], lid)}</button>` : ''}
        ${fr > 0 && !p.g ? `<button class="btn s g" data-a="pGar" data-l="${lid}" data-p="${p.id}" ${!canL(lid, garCost(p)) ? 'disabled' : ''}>+ Garaż · ${mL(garCost(p), lid)}</button>` : ''}
        ${p.lv < PMAX ? `<button class="btn s" data-a="pLv" data-l="${lid}" data-p="${p.id}" ${!canL(lid, pLvCost(lid, p)) ? 'disabled' : ''}>Poziom +1 · ${mL(pLvCost(lid, p), lid)}</button>` : ''}
        <button class="btn s" data-a="pInfo" data-l="${lid}" data-p="${p.id}">Więcej</button></div></div>`; }).join('') || '<div class="mut small" style="margin:4px 0">Nie masz tu działki. Kup ją, żeby coś zbudować.</div>'}
    <div class="mut small" style="margin:10px 0 6px">Kup działkę ${lmapOn() ? '(potem dotknij mapy)' : ''}:</div>
    <div class="pbuy">${PSZ.map((z, sz) => { const n = pCount(L, sz), c = plotCost(lid, sz), full = n >= lim[sz];
      return `<button class="btn s ${sz === 1 ? 'p' : ''}" data-a="${lmapOn() ? 'plotPick' : 'plotBuy'}" data-l="${lid}" data-sz="${sz}" ${!op || full || !canL(lid, c) ? 'disabled' : ''}><b>${z.n}</b><small>${full ? 'limit' : mL(c, lid)} · ${n}/${lim[sz]}</small></button>`; }).join('')}</div></div>
    ${l.port ? `<div class="row" style="margin-top:8px"><div class="grow">Port: ${L.port ? '<b class="pos">czynny</b>' : '<span class="mut">brak</span>'}</div>
      ${L.port ? '' : `<button class="btn s p" data-a="port" data-l="${lid}" ${!canL(lid, PORT_COST) || !op ? 'disabled' : ''}>Zbuduj — ${mL(PORT_COST, lid)}</button>`}</div>` : ''}</div>`;
  h += `<h2>Zakłady — ${l.n}</h2>`;
  if (!L.bld.length) h += `<div class="card mut">Brak zakładów. Zbuduj coś poniżej.</div>`;
  for (const b of L.bld) h += bCardHtml(lid, b);
  const dep = DEP.find(x => x.id === ui.dep);
  const selP = plots(L).find(p => p.id == ui.plot);
  h += `<div class="deph"><h2 class="grow">${dep ? `${dep.i} ${dep.n}` : `Wybierz dział przemysłu`}<span class="mut small"> · ${selP ? `budujesz na: ${pName(selP).toLowerCase()} (wolne ${pFree(L, selP)})` : plots(L).some(p => pFree(L, p) > 0) ? 'na pierwszej pasującej działce' : 'najpierw kup działkę'}</span></h2>
    <div class="depbtns"><button class="btn s b" data-a="recipes">☰ Przepisy</button><button class="btn s b" data-a="priceMap">🗺 Mapa cen</button>${dep ? `<button class="btn s b" data-a="dep" data-v="">‹</button>` : ''}</div></div>`;
  if (!dep) {
    h += `<div class="deps">${DEP.map(x => { const n = L ? L.bld.filter(b => B[b.t].d === x.id).length : 0, k = Object.values(B).filter(d => d.d === x.id).length;
      return `<button class="depc" data-a="dep" data-v="${x.id}"><span class="depi">${x.i}</span><b>${x.n}</b><span class="mut small">${k} zakład${k > 4 ? 'ów' : k > 1 ? 'y' : ''}${n ? ` · masz tu ${n}` : ''}</span><span class="depgo">›</span></button>`; }).join('')}</div>`;
    return h;
  }
  for (const [id, d] of Object.entries(B).filter(([, d]) => d.d === dep.id)) {
    const ti = d.t, cost = d.cost, bon = d.in ? t.fac : t.raw, tp = pickPlot(L, id, ui.plot), r = REQ(id);
    const rb = !d.in ? Object.keys(d.out).map(g => resF(S, lid, g)).reduce((a, b) => Math.max(a, b), 0) : 1, tot = bon * rb;
    h += `<div class="card rise"><div class="row"><div class="grow"><span class="tier t${ti}">${TIER[ti]}</span><span class="bname">${d.n}</span>${Math.abs(tot - 1) > .005 ? ` <span class="${tot > 1 ? 'pos' : 'neg'} small">${tot > 1 ? '+' : '−'}${Math.round(Math.abs(tot - 1) * 100)}%</span>` : ''}</div>
      <button class="btn s p" data-a="build" data-l="${lid}" data-b="${id}" data-p="${tp ? tp.id : ''}" ${!canL(lid, cost) || !tp || !op ? 'disabled' : ''}>${mL(cost, lid)}</button></div>
      <div class="flow">${flowTxt(d, capQ(id, 1) * (1 + .08 * S.perk.prod), lid)}</div><div class="mut small" style="margin-top:4px">Poziomy 1–${LVMAX}: ${uq(d.c[0], mainG(id))} → ${uq(d.c[1], mainG(id))} /h · <span class="psz s${r}"></span> ${PSZ[r].n} działka${r < 2 ? ' lub większa' : ''}${tp ? '' : ' — <span class="neg">brak wolnego miejsca</span>'}</div></div>`;
  }
  return h;
}

// ===== PRZEPISY =====
function openRecipes() {
  $('modal').hidden = false;
  const q = (ui.rq || '').toLowerCase(), dsel = ui.rdep || '';
  const rows = Object.entries(B).filter(([, d]) => (!dsel || d.d === dsel) && (!q || d.n.toLowerCase().includes(q) || Object.keys({ ...d.in, ...d.out }).some(g => G[g].n.toLowerCase().includes(q))));
  const gl = (o) => Object.entries(o).map(([g, v]) => `<span class="rg">${qty(v)} ${G[g].u} ${G[g].n}</span>`).join(' + ');
  const body = DEP.filter(x => rows.some(([, d]) => d.d === x.id)).map(x => `<h2>${x.i} ${x.n}</h2>` + rows.filter(([, d]) => d.d === x.id).map(([id, d]) =>
    `<div class="card rcp"><div class="row"><div class="grow"><span class="tier t${d.t}">${TIER[d.t]}</span><span class="bname">${d.n}</span></div><span class="mut small">od ${mH(d.cost)}</span></div>
      <div class="flow">${d.in ? gl(d.in) + ' → ' : ''}${gl(d.out)}</div>
      <div class="mut small">Wydajność: ${uq(d.c[0], mainG(id))}/h (poz. 1) → ${uq(d.c[1], mainG(id))}/h (poz. ${LVMAX})</div></div>`).join('')).join('') || '<div class="card mut">Nic nie znaleziono.</div>';
  $('modal').innerHTML = `<div class="sheet tall"><div class="row"><b class="grow" style="font-size:17px">☰ Przepisy na produkty</b><button class="btn s" data-a="close">Zamknij</button></div>
    <div class="grid2" style="margin:10px 0"><input id="rq" data-rq="1" placeholder="Szukaj towaru lub zakładu" value="${esc(ui.rq || '')}">
    <select data-in="rdep"><option value="">Wszystkie działy</option>${DEP.map(x => `<option value="${x.id}" ${x.id === dsel ? 'selected' : ''}>${x.i} ${x.n}</option>`).join('')}</select></div>
    <div class="mut small" style="margin-bottom:6px">Przepis na 1 jednostkę produktu. Ceny w ${homeCur()}.</div><div id="rcpBody">${body}</div></div>`;
  if (q) { const i = $('rq'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
}
// ===== MAPA CEN =====
let CPTS = null, PMAP = null;
function ctryPts() { // największa miejscowość każdego państwa
  if (CPTS) return CPTS; const best = {};
  for (const l of LOCS) if (l.cc && (!best[l.cc] || (l.pop || 0) > (best[l.cc].pop || 0))) best[l.cc] = l;
  return CPTS = Object.values(best);
}
function priceData(g) {
  const hc = homeCur(), pts = ctryPts().map(l => ({ l, v: lBase(S, l.id, g) })), vs = pts.map(p => p.v), mn = Math.min(...vs), mx = Math.max(...vs);
  return { pts, mn, mx, hc, geo: { type: 'FeatureCollection', features: pts.map(p => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [p.l.lo, p.l.la] },
    properties: { k: mx > mn ? (p.v - mn) / (mx - mn) : .5, t: fmtC(p.v * rate(hc), hc), cc: p.l.cc } })) } };
}
function openPriceMap() {
  $('modal').hidden = false;
  const g = ui.pmg || ui.buyG || 'zboze', D = priceData(g), srt = [...D.pts].sort((a, b) => b.v - a.v);
  const row = p => `<div class="row pmr"><span class="grow">${flag(p.l.cc)} ${esc(cName(p.l.cc))}</span><span class="pmbar"><i style="width:${(D.mx > D.mn ? (p.v - D.mn) / (D.mx - D.mn) : .5) * 100}%"></i></span><b class="n">${mC(p.v, D.hc)}</b></div>`;
  $('modal').innerHTML = `<div class="sheet tall"><div class="row"><b class="grow" style="font-size:17px">🗺 Mapa cen zasobów</b><button class="btn s" data-a="close">Zamknij</button></div>
    <select data-in="pmg" style="margin:10px 0">${DEP.map(x => { const gs = GK.filter(k => GDEP(k) === x.id); return gs.length ? `<optgroup label="${x.n}">${gs.map(k => `<option value="${k}" ${k === g ? 'selected' : ''}>${G[k].n}</option>`).join('')}</optgroup>` : ''; }).join('')}</select>
    <div id="pmap" class="pmap"></div>
    <div class="pmleg"><span>${mC(D.mn, D.hc)}</span><i></i><span>${mC(D.mx, D.hc)}</span></div>
    <div class="mut small" style="margin:6px 2px 4px">Cena w największym mieście każdego kraju, przed podatkiem, w ${D.hc}. Surowce są tańsze tam, gdzie ich dużo, i blisko producentów — wieź je tam, gdzie są drogie.</div>
    <h2>Najdrożej</h2><div class="card">${srt.slice(0, 8).map(row).join('')}</div>
    <h2>Najtaniej</h2><div class="card">${srt.slice(-8).reverse().map(row).join('')}</div></div>`;
  drawPriceMap(D);
}
function drawPriceMap(D) {
  const el = $('pmap'); if (!el) return;
  if (!window.maplibregl || ui.noGL) { el.remove(); return; }
  try { if (PMAP) PMAP.remove(); } catch (e) {}
  try {
    const m = PMAP = new maplibregl.Map({ container: el, style: styleUrl('caros'), center: [15, 50], zoom: 2.6, attributionControl: { compact: true }, dragRotate: false, pitchWithRotate: false });
    m.touchZoomRotate.disableRotation();
    m.on('style.load', () => {
      try { applyCaros(m); } catch (e) {}
      m.addSource('pm', { type: 'geojson', data: D.geo });
      m.addLayer({ id: 'pm-c', type: 'circle', source: 'pm', paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 2, 6, 6, 14],
        'circle-color': ['interpolate', ['linear'], ['get', 'k'], 0, '#3fb4ff', .5, '#f5c542', 1, '#ff5a4f'], 'circle-stroke-width': 1.5, 'circle-stroke-color': '#0b0e12', 'circle-opacity': .95 } });
      m.addLayer({ id: 'pm-t', type: 'symbol', source: 'pm', minzoom: 3.4, layout: { 'text-field': ['get', 't'], 'text-size': 11, 'text-offset': [0, 1.3], 'text-font': ['Noto Sans Bold'] },
        paint: { 'text-color': '#e8eef5', 'text-halo-color': '#0b0e12', 'text-halo-width': 1.4 } });
      m.on('click', 'pm-c', e => { const p = e.features[0].properties; toast(`${flag(p.cc)} ${cName(p.cc)}: ${p.t}`); });
    });
  } catch (e) { el.remove(); }
}
// ===== KANTOR =====
const fxTxt = (a, b) => { const r = rate(b) / rate(a); return `1 ${a} = ${r >= 100 ? Math.round(r).toLocaleString('pl-PL') : r.toFixed(r >= 1 ? 3 : 5).replace('.', ',')} ${b}`; };
function exPreview() {
  const e = ui.ex, a = parseFloat(String(e.amt).replace(',', '.')) || 0, got = a / rate(e.from) * rate(e.to) * (1 - SPREAD);
  return a > 0 ? `Otrzymasz ≈ <b>${fmtC(got, e.to)}</b> · ${fxTxt(e.from, e.to)} · prowizja ${String(SPREAD * 100).replace('.', ',')}%` : `${fxTxt(e.from, e.to)} · prowizja ${String(SPREAD * 100).replace('.', ',')}%`;
}
function kantor() {
  const hc = homeCur();
  const ws = Object.keys(S.w).filter(c => c === hc || Math.abs(S.w[c]) >= .005).sort((a, b) => (b === hc) - (a === hc) || wal(S, b) / rate(b) - wal(S, a) / rate(a));
  const need = [...new Set([...ws, ...Object.keys(S.lic || {}).map(curOfCC), ...Object.keys(S.L).map(curOf), 'EUR', 'USD', 'GBP', 'PLN', 'CHF'])];
  const all = [...need, ...Object.keys(FX0).filter(c => !need.includes(c)).sort()];
  const e = ui.ex || (ui.ex = { from: hc, to: need.find(c => c !== hc) || 'EUR', amt: '' });
  if (!ws.includes(e.from)) e.from = ws[0];
  if (e.to === e.from) e.to = all.find(c => c !== e.from);
  const trend = c => { if (c === hc) return ''; const now = rate(hc) / rate(c), was = (FX0[hc] * ((S.fxp || {})[hc] || 1)) / (FX0[c] * ((S.fxp || {})[c] || 1)), ch = (now - was) / was * 100;
    return `<span class="${ch >= 0 ? 'pos' : 'neg'} small">${ch >= 0 ? '▲' : '▼'} ${Math.abs(ch).toFixed(2).replace('.', ',')}%</span>`; };
  return `<h2 class="kantor">Kantor i portfele</h2><div class="card">
    ${ws.map(c => `<div class="row wallet"><div class="grow"><b>${fmtC(wal(S, c), c)}</b><div class="mut small">${esc(curName(c))}${c !== hc ? ' · ' + fxTxt(c, hc) : ' · waluta siedziby'}</div></div>
      <div class="n">${c !== hc ? `≈ ${fmtC(wal(S, c) / rate(c) * rate(hc), hc)}<br>` : ''}${trend(c)}</div></div>`).join('')}
    <div class="grid2" style="margin-top:10px"><div><label class="f">Z waluty</label><select data-in="exFrom">${ws.map(c => `<option value="${c}" ${c === e.from ? 'selected' : ''}>${c} · ${fmtC(wal(S, c), c)}</option>`).join('')}</select></div>
      <div><label class="f">Na walutę</label><select data-in="exTo">${all.filter(c => c !== e.from).map(c => `<option value="${c}" ${c === e.to ? 'selected' : ''}>${c} — ${esc(curName(c))}</option>`).join('')}</select></div></div>
    <label class="f" for="exA">Kwota (${e.from})</label><div class="row"><input id="exA" data-exa="1" type="number" inputmode="decimal" min="0" step="any" value="${esc(e.amt)}" placeholder="0"><button class="btn s" data-a="exMax">Max</button></div>
    <div id="exOut" class="mut small" style="margin:8px 2px">${exPreview()}</div>
    <div class="btns"><button class="btn p" data-a="exch">Wymień</button></div></div>`;
}
function bestNear(lid, g) { // najlepsza firma w 25 najbliższych miejscowościach (ląd)
  let b = null; for (const id of [lid, ...vehDests(lid)].slice(0, 26)) { const f = bestFirm(S, id, g); if (!f) continue; const p = fPrice(S, f, g) * (1 - taxOf(id)); if (!b || p > b.p) b = { id, f, p }; } return b;
}
function pqRes() { return findLocs(ui.pq, () => true).map(l => `<button class="chipb" data-a="pqSet" data-v="${l.id}">${flag(l.cc)} ${esc(l.n)} <small>${fmt(popOf(l.id))}</small></button>`).join(''); }
const ctFor = (fid, g) => (S.ct || []).find(c => c.fid === fid && c.g === g && c.st === 'on');
const ctHit = (c, t) => !!(t && t.dr && t.g === c.g && sameFirm(t.dr, c));
function ctServ(c) { // kto wozi na ten kontrakt: grupy (okna) i pojedyncze pojazdy
  const r = [];
  for (const gr of S.vg || []) gr.sch.forEach((x, i) => { if (slotRq(x).some(t => ctHit(c, t))) r.push(`👥 ${esc(gr.n)}${gr.sch.length > 1 ? ` (${winTxt(x)})` : ''} · ${gr.vs.length} poj.`); });
  for (const [u, sh] of allU()) { if (!sh && grpOf(u)) continue; if (uRq(u).some(t => ctHit(c, t))) r.push(`${uIc(u, sh)} ${esc(uName(u, sh))}`); }
  return r; }
const ctServTxt = c => { const r = ctServ(c); return `<div class="ctSv ${r.length ? '' : 'no'}">${r.length ? `Wozi: ${r.join(' · ')}` : '⚠️ Nikt na to nie wozi — wyślij pojazd albo przydziel grupę'}</div>`; };
function ctGrpSheet(id) { // przydziel kontrakt grupie pojazdów: wybór grupy i okna
  const c = (S.ct || []).find(x => x.id === id && x.st === 'on'), m = $('modal'); if (!c) { m.hidden = true; return; }
  const vg = S.vg || [];
  m.hidden = false;
  m.innerHTML = `<div class="sheet bzDet ctgS"><div class="row"><b class="grow" style="font-size:19px">👥 Przydziel grupie</b><button class="btn s" data-a="close">Zamknij</button></div>
    <div class="ctPick on" style="margin:4px 0 10px"><span class="pi">📄</span><span class="grow"><b>${esc(c.fn)}</b><small>${esc(LOC[c.lid].n)} · ${uq(c.per, c.g)} ${G[c.g].n} / dzień · ${mL(c.price, c.lid)}/${G[c.g].u}</small></span></div>
    <div class="mut small" style="margin-bottom:8px">Wybierz grupę i okno czasowe. Potem wskażesz, skąd brać towar — pojazdy z grupy będą wozić dzienną normę w kółko, a po jej wykonaniu zrobią to, co ustawisz.</div>
    ${vg.length ? vg.map(gr => `<div class="ctgG"><div class="row"><b class="grow">👥 ${esc(gr.n)}</b><span class="mut small">${gr.vs.length} ${pl(gr.vs.length, 'pojazd', 'pojazdy', 'pojazdów')}</span><button class="btn s" data-a="grpEd" data-id="${gr.id}">Edytuj</button></div>
      ${gr.sch.map((x, i) => { const rq = slotRq(x), on = rq.some(t => ctHit(c, t));
        return `<div class="ctgW ${on ? 'on' : ''}"><span class="grow"><b>${gr.sch.length > 1 ? `Okno ${i + 1} · ` : ''}${winTxt(x).replace(/^c/, 'C')}</b><small>${on ? '✓ już wozi na ten kontrakt' : rq.length ? `${rq.length} ${pl(rq.length, 'zlecenie', 'zlecenia', 'zleceń')} — kontrakt dojdzie jako kolejne` : 'puste — pojazdy stoją'}</small></span>
          ${on ? '' : `<button class="btn s p" data-a="ctGrpGo" data-id="${esc(c.id)}" data-g="${gr.id}" data-i="${i}" ${gr.vs.length ? '' : 'disabled'}>${rq.length ? '+ Dodaj' : 'Przydziel'}</button>`}</div>`; }).join('')}
      ${gr.vs.length ? '' : '<div class="mut small" style="margin-top:4px">Grupa nie ma pojazdów — dodaj je w „Edytuj”.</div>'}</div>`).join('')
      : '<div class="card mut small">Nie masz jeszcze grup pojazdów.</div>'}
    <div class="btns" style="margin-top:10px"><button class="btn" data-a="grpNew">+ Nowa grupa</button></div></div>`;
}
function kontrakty() {
  const on = (S.ct || []).filter(c => c.st === 'on');
  let h = xkSec() + `<h2>Kontrakty z ofert firm (${on.length}/${CT_MAX})</h2><div class="card">`;
  for (const c of on) { const di = Math.min(cDay(S, c), c.days - 1), d = c.done[di] || 0;
    h += `<div class="ctr"><div class="grow"><b>${esc(c.fn)}</b> <span class="mut small">· ${esc(LOC[c.lid].n)}</span>
      <div class="small">${uq(c.per, c.g)} ${G[c.g].n} / dzień · ${mL(c.price, c.lid)}/${G[c.g].u} · dzień ${di + 1}/${c.days}</div>
      <div class="bar ${d >= c.per ? '' : 'y'}"><i style="width:${Math.min(100, d / c.per * 100)}%"></i></div><div class="mut small">Dziś dostarczono ${uq(d, c.g)} z ${uq(c.per, c.g)} · kara za brak: 25% wartości</div>${ctServTxt(c)}</div>
      <div class="ctb"><button class="btn s p" data-a="ctSend" data-id="${esc(c.id)}">🚚 Wyślij</button><button class="btn s" data-a="ctGrp" data-id="${esc(c.id)}">👥 Grupie</button><button class="btn s" data-a="ctDrop" data-id="${c.id}">Zerwij</button></div></div>`; }
  if (!on.length) h += `<div class="mut small">Brak kontraktów. Firmy dają stałą, wyższą cenę za dostawy codziennie przez kilka dni. Przyjęty kontrakt widać na mapie jako zielony punkt.</div>`;
  const near = [...new Set(Object.keys(S.L).flatMap(id => [id, ...vehDests(id).slice(0, 8)]))].slice(0, 40);
  const offs = near.flatMap(offersOf).filter(o => !(S.ct || []).some(c => c.id === o.id)).sort((a, b) => b.price * b.per - a.price * a.per).slice(0, 10);
  if (offs.length) h += `<div class="mut small" style="margin:10px 0 4px">Oferty w okolicy — zmieniają się co kilka godzin:</div>` + offs.map(o => `<div class="ctr"><div class="grow"><b>${esc(o.fn)}</b> <span class="mut small">· ${esc(LOC[o.lid].n)}</span>${S.clock - o.from < HOUR ? ' <span class="ctNew">nowa</span>' : ''}
      <div class="small">${uq(o.per, o.g)} ${G[o.g].n} / dzień przez ${o.days} dni · <b>${mL(o.price, o.lid)}</b>/${G[o.g].u}</div><div class="mut small">oferta wygasa za ${durTxt(Math.max(0, o.until - S.clock))}</div></div>
      <button class="btn s p" data-a="ctAcc" data-id="${esc(o.id)}" ${on.length >= CT_MAX ? 'disabled' : ''}>Przyjmij</button></div>`).join('') + `<button class="btn s p" style="margin-top:10px;width:100%" data-a="ktSite">📄 Wszystkie kontrakty — kontrakty.xyx</button>`;
  return h + `</div>`;
}
// ===== KONTRAKTY Z FIRMAMI (AI): sprzedaż — też eksport na inne kontynenty — i kupno; cenę, ilość, terminy i dostawę ustalacie na czacie =====
// S.xk: { id, dir: 'sell'|'buy', g, lid, sid, o: {p,q,n,ev,d0,dl,m}, sc, st: open|on|done|end, t, cand, ci, nx, bids: [...], deal }
FIN.eksp = 'Eksport: transport, cło';
const XDL = {
  sell: { exw: ['🏠', 'Odbiór z magazynu', 'kupiec przyjeżdża po towar i sam płaci transport — najniższa cena'], term: ['⚓', 'Do terminalu', 'wysyłasz do portu/terminalu w swoim kraju, dalej płaci kupiec'], dap: ['🚚', 'Do kupca', 'płacisz cały transport i cło aż do kupca — najwyższa cena'] },
  buy: { exw: ['🏠', 'Odbiór u sprzedawcy', 'Twoje ciężarówki jadą po towar (ten sam ląd) — najniższa cena'], term: ['⚓', 'Do terminalu', 'sprzedawca dowozi do terminalu w Twoim kraju, odbierasz ciężarówkami'], dap: ['🚚', 'Do magazynu', 'sprzedawca dowozi pod Twój magazyn — najwyższa cena'] } };
const XM = [['auto', '⚡ Najtaniej'], ['sea', '🚢 Statek'], ['rail', '🚆 Pociąg'], ['road', '🚛 TIR'], ['air', '✈️ Samolot']];
const xr = (a, b) => a + Math.random() * (b - a);
const xPick = a => a[Math.floor(Math.random() * a.length)];
const xDn = n => `${n} ${pl(n, 'dzień', 'dni', 'dni')}`;
function xkRound(usd, lid) { const c = curOf(lid), v = usd * rate(c), st = v >= 5000 ? 10 : v >= 200 ? 1 : v >= 20 ? .1 : .01; return Math.max(st, Math.round(v / st) * st) / rate(c); }
const xkMags = () => { const r = []; for (const lid in S.L) for (const st of stores(S.L[lid])) if (st.k === 'm') r.push({ lid, sid: st.id, st }); return r; };
const XNP = {}, XNA = {}; // najbliższy port / lotnisko cargo (pamięć)
const xkPort = A => A.port ? A : XNP[A.id] !== undefined ? XNP[A.id] : (XNP[A.id] = imNear(imPorts(), A, A.ld) || imNear(imPorts(), A));
const xkAir = A => (A.pop || 0) >= 250000 ? A : XNA[A.id] !== undefined ? XNA[A.id] : (XNA[A.id] = imNear(imAirs(), A, A.ld) || imNear(imAirs(), A));
function xkLeg(a, z, m, q, g) { // fracht przewoźnika z miasta a do z: koszt, czas (h), cło
  const A = LOC[a], Z = LOC[z]; if (!A || !Z || !(q > 0) || !G[g]) return { ok: 0, why: '—' };
  if (a === z) return { ok: 1, m: m === 'auto' ? 'road' : m, fr: 0, h: 0, km: 0, duty: 0, cus: 0, tot: 0, via: A.n };
  const tn = q * G[g].w, same = landG(A.ld) === landG(Z.ld), d = gcL(A, Z); let km = 0, h = 0, perT = 0, mn = 0, via = '';
  if (m === 'road') { if (!same) return { ok: 0, why: 'inny kontynent — TIR nie dojedzie' }; km = d * 1.25; if (km > 6000) return { ok: 0, why: 'ponad 6000 km — za daleko na TIR' }; h = km / 70 + 6; perT = 20 + .06 * km; mn = 300; via = `${A.n} → ${Z.n}`; }
  else if (m === 'rail') { if (!same) return { ok: 0, why: 'pociąg tylko na tym samym lądzie' }; if (d < 800) return { ok: 0, why: 'za blisko na pociąg' }; km = d * 1.25; h = (km / 650 + 3) * 24 / IMK; perT = 60 + .028 * km; mn = 800; via = `${A.n} → ${Z.n}`; }
  else if (m === 'sea') { const pa = xkPort(A), pz = xkPort(Z);
    if (!pa || !pz || gcL(A, pa) > 2500 || gcL(Z, pz) > 2500) return { ok: 0, why: 'brak portu w pobliżu' }; if (pa.id === pz.id) return { ok: 0, why: 'ten sam port — statek bez sensu' };
    const pre = (gcL(A, pa) + gcL(pz, Z)) * 1.25; km = gcL(pa, pz) * 1.7; h = (km / 550 + 5 + pre / 600) * 24 / IMK; perT = 30 + .006 * km + .06 * pre; mn = 500; via = `${pa.n} → ${pz.n}`; km += pre; }
  else if (m === 'air') { const pa = xkAir(A), pz = xkAir(Z);
    if (!pa || !pz || pa.id === pz.id) return { ok: 0, why: 'za blisko na samolot' }; const pre = (gcL(A, pa) + gcL(pz, Z)) * 1.25; km = gcL(pa, pz); h = (km / 800 + 36 + pre / 70) / IMK; perT = 500 + .4 * km + .06 * pre; mn = 250; via = `${pa.n} → ${pz.n}`; km += pre; }
  else return { ok: 0, why: '—' };
  const fr = Math.max(mn, perT * tn), duty = dutyOf(a, z, g, q), cus = A.cc !== Z.cc && !(EU.has(A.cc) && EU.has(Z.cc)) ? 120 : 0;
  return { ok: 1, m, fr, h, km, duty, cus, tot: fr + duty + cus, via };
}
function xkBest(a, z, m, q, g) { // m = 'auto' → najtańszy możliwy
  if (m && m !== 'auto') return xkLeg(a, z, m, q, g);
  let b = null, why = 'nie da się tam dowieźć'; for (const k of ['road', 'rail', 'sea', 'air']) { const r = xkLeg(a, z, k, q, g); if (r.ok && (!b || r.tot < b.tot)) b = r; else if (!r.ok && k === 'sea') why = r.why; }
  return b || { ok: 0, why };
}
function xkTerm(lid, m) { const l = LOC[lid]; if (!l) return null; return imTerms(m === 'air' ? 'air' : m === 'sea' ? 'sea' : 'rail', l.cc).sort((a, b) => gcL(l, a) - gcL(l, b))[0] || null; }
function xkCost(x, fl, o) { // kto ile płaci za transport jednej partii; h — ile trwa wysyłka strony, która wysyła
  const g = x.g, q = o.q, me = x.lid; if (!LOC[fl] || !(q > 0)) return { ok: 0, why: '—' };
  if (x.dir === 'sell') {
    if (o.dl === 'exw') { const R = xkBest(me, fl, o.m, q, g); return R.ok ? { ok: 1, me: 0, fi: R.tot, h: 0, R } : { ok: 0, why: R.why }; }
    if (o.dl === 'term') { const mm = o.m === 'auto' ? (xkBest(me, fl, 'auto', q, g).m || 'sea') : o.m, T = o.T ? LOC[o.T] : xkTerm(me, mm); if (!T) return { ok: 0, why: 'brak terminalu w Twoim kraju' };
      const R = xkBest(T.id, fl, o.m === 'auto' ? mm : o.m, q, g); if (!R.ok) return { ok: 0, why: R.why }; const Lc = xkLeg(me, T.id, 'road', q, g);
      return { ok: 1, me: Lc.ok ? Lc.fr : 0, fi: R.tot, h: Lc.ok ? Lc.h : 0, R, T, Lc }; }
    const R = xkBest(me, fl, o.m, q, g); return R.ok ? { ok: 1, me: R.tot, fi: 0, h: R.h, R } : { ok: 0, why: R.why };
  }
  if (o.dl === 'exw') { if (LOC[me].ld !== LOC[fl].ld) return { ok: 0, why: 'odbiór własnymi ciężarówkami tylko na tym samym lądzie' }; const R = xkLeg(fl, me, 'road', q, g); return { ok: 1, me: R.ok ? R.fr : 0, fi: 0, h: 0, R: R.ok ? R : null, own: 1 }; }
  if (o.dl === 'term') { const mm = o.m === 'auto' ? (xkBest(fl, me, 'auto', q, g).m || 'sea') : o.m, T = o.T ? LOC[o.T] : xkTerm(me, mm); if (!T) return { ok: 0, why: 'brak terminalu w Twoim kraju' };
    const R = xkBest(fl, T.id, o.m === 'auto' ? mm : o.m, q, g); if (!R.ok) return { ok: 0, why: R.why }; const Lc = xkLeg(T.id, me, 'road', q, g);
    return { ok: 1, me: Lc.ok ? Lc.fr : 0, fi: R.tot, h: R.h, R, T, own: 1 }; }
  const R = xkBest(fl, me, o.m, q, g); return R.ok ? { ok: 1, me: 0, fi: R.tot, h: R.h, R } : { ok: 0, why: R.why };
}
const xkDmin = (x, o, C) => o.dl === 'exw' && x.dir === 'sell' ? 1 : Math.max(1, Math.ceil((C.h + (x.dir === 'sell' ? 3 : 12)) / 24));
function xkVal(x, b, o) { // granica firmy za jednostkę: sprzedaż — najwyższa cena, jaką zapłaci; kupno — najniższa, za jaką sprzeda
  const C = xkCost(x, b.flid, o); if (!C.ok) return { ok: 0, why: C.why };
  const dm = xkDmin(x, o, C); if (o.d0 < dm) return { ok: 0, dMin: dm, C, why: `pierwsza partia najwcześniej za ${xDn(dm)}` };
  const r = o.q / b.qP; let f = 1;
  if (x.dir === 'sell') { if (r > 1.5) f -= Math.min(.15, (r - 1.5) * .06); if (r < .4) f -= .03; f += Math.min(.05, Math.max(0, o.n - 3) * .01); if (b.ty === 'pi') f += o.d0 <= b.dP ? .04 : -.05;
    return { ok: 1, C, L: b.lim * f - C.fi / o.q }; }
  if (r > 1.5) f += Math.min(.12, (r - 1.5) * .05); if (r < .4) f += .04; f -= Math.min(.05, Math.max(0, o.n - 3) * .01);
  return { ok: 1, C, L: b.lim * f + C.fi / o.q };
}
const xkOff = (x, b, L) => x.dir === 'sell' ? L * (b.of + (1 - b.of) * b.k) : L * (b.of - (b.of - 1) * b.k); // ich propozycja przy obecnym ustępstwie b.k (0…1)
function xkCands(x) { // firmy na świecie, które kupią (sprzedaż) albo sprzedadzą (kupno) ten towar — od najlepszych dla Ciebie
  const o = x.o, key = [x.dir, x.g, x.lid, o.dl, o.m, o.q, x.sc, Math.floor(S.clock / HOUR)].join('|'); ui.xkCC = ui.xkCC || {}; if (ui.xkCC[key]) return ui.xkCC[key];
  const g = x.g, me = LOC[x.lid], lg = landG(me.ld), out = [];
  for (const l of imSrcC()) {
    if (l.id === x.lid) continue; const ab = landG(l.ld) !== lg; if ((x.sc === 'abroad' && !ab) || (x.sc === 'land' && ab)) continue; if (imBan(l.cc, me.cc) || imBan(me.cc, l.cc)) continue;
    let best = null, bp = x.dir === 'sell' ? -Infinity : Infinity;
    for (const f of firmsOf(l.id)) { if (f.k === 'terminal' || !f.gs.includes(g) || (x.dir === 'buy' && f.k === 'hurtw')) continue; const p = fPrice(S, f, g); if (x.dir === 'sell' ? p > bp : p < bp) { bp = p; best = f; } }
    if (!best) continue;
    const C = xkCost(x, l.id, o); if (!C.ok) continue;
    const v = x.dir === 'sell' ? bp * 1.12 - C.fi / o.q : bp * 1.15 * .9 + C.fi / o.q, n = x.dir === 'sell' ? v - C.me / o.q : v + C.me / o.q;
    if (x.dir === 'sell' && n <= 0) continue;
    out.push({ fid: best.id, flid: l.id, p: bp, v, n, ab });
  }
  out.sort((a, b) => x.dir === 'sell' ? b.n - a.n : a.n - b.n);
  return ui.xkCC[key] = out.slice(0, 16);
}
function xkSay(b, w, t, o, k) { t = String(t).replace(/\.\.(?!\.)/g, '.').replace(/\s+/g, ' ').trim(); b.msgs.push({ w, t: S.clock, x: t, o: o ? { ...o } : null, k: k || '' }); if (b.msgs.length > 40) b.msgs.splice(0, b.msgs.length - 40); if (w === 'ai') b.u = (b.u || 0) + 1; }
function xkTT(x, o) { // warunki w jednej linijce
  const g = x.g, d = XDL[x.dir][o.dl];
  return `<b>${mL(o.p, x.lid)}/${G[g].u}</b> · ${uq(o.q, g)}${o.n > 1 ? ` × ${o.n} ${pl(o.n, 'partia', 'partie', 'partii')} co ${xDn(o.ev)}` : ' — jedna partia'} · pierwsza za ${xDn(o.d0)} · ${d[0]} ${d[1].toLowerCase()}${o.m && o.m !== 'auto' && !(o.dl === 'exw' && x.dir === 'buy') ? ` · ${IMM[o.m].ic}` : ''}`;
}
function xkArrive(s, x) { // nowa firma odpowiada na ofertę (najpierw „pisze…”)
  const c = x.cand[x.ci++]; x.nx = s.clock + xr(30, 120) * 1000; if (!c) return; const f = firmById(c.flid, c.fid); if (!f || x.bids.some(b => b.fid === c.fid)) return;
  const ty = xPick(['tw', 'el', 'el', 'pi']), g = x.g, sell = x.dir === 'sell', same = !c.ab;
  const qP = Math.max(qMin(g), qI(g, x.o.q * xPick([.5, .7, 1, 1, 1, 1.3, 2]))), C0 = xkCost(x, c.flid, x.o), dm = C0.ok ? xkDmin(x, x.o, C0) : 1;
  x.bids.push({ id: 'b' + (x.bids.length + 1), fid: c.fid, flid: c.flid, fn: f.n, cc: LOC[c.flid].cc, ty, qP, qMax: Math.max(qMin(g), qI(g, qP * 2.5)), dP: Math.max(dm, x.o.d0 - 1),
    lim: sell ? c.p * xr(1.04, 1.22) * (ty === 'pi' ? 1.05 : 1) : c.p * 1.15 * xr(.82, .96), of: sell ? (ty === 'tw' ? xr(.76, .83) : xr(.86, .92)) : (ty === 'tw' ? xr(1.2, 1.28) : xr(1.08, 1.14)),
    soft: ty === 'tw' ? xr(.22, .32) : xr(.42, .58), pat: (ty === 'tw' ? 3 : ty === 'pi' ? 4 : 5) + (Math.random() < .4 ? 1 : 0), k: 0, r: 0, fin: 0,
    pdl: sell ? (same ? xPick(['exw', 'exw', 'dap', 'term']) : xPick(['dap', 'dap', 'term', 'exw'])) : (same ? xPick(['dap', 'exw', 'term']) : xPick(['dap', 'term', 'term'])),
    st: 'talk', msgs: [], o: null, my: { ...x.o }, due: s.clock + xr(6, 15) * 1000, pend: 'open', u: 0 });
}
function xkFix(s, x, b, o0) { // dopasuj niewykonalne warunki: termin, sposób dostawy, wielkość partii → { o, V, notes }
  let o = { ...o0 }, V = xkVal(x, b, o); const notes = [], sell = x.dir === 'sell';
  if (!V.ok && V.dMin) { const R = V.C && V.C.R; notes.push(`${R && R.h > 1 ? `${IMM[R.m].ic} ${esc(R.via)} to ok. ${durTxt(R.h * HOUR)} drogi, więc ` : ''}pierwsza partia ${sell ? 'może dotrzeć' : 'będzie gotowa'} najwcześniej za ${xDn(V.dMin)}.`); o.d0 = V.dMin; V = xkVal(x, b, o); }
  if (!V.ok) { const was = o.dl; for (const dl of [b.pdl, 'dap', 'term', 'exw']) { if (dl === was) continue; const o2 = { ...o, dl }; let V2 = xkVal(x, b, o2); if (!V2.ok && V2.dMin) { o2.d0 = V2.dMin; V2 = xkVal(x, b, o2); }
      if (V2.ok) { notes.push(`„${XDL[x.dir][was][1]}” nie wchodzi w grę (${esc(V.why)}) — proponujemy: ${XDL[x.dir][dl][1].toLowerCase()}.`); o = o2; V = V2; break; } } }
  if (V.ok && o.q > b.qMax + 1e-9) { notes.push(`${uq(o.q, x.g)} w jednej partii to dla nas za dużo — najwyżej ${uq(b.qMax, x.g)}.`); o.q = b.qMax; V = xkVal(x, b, o); }
  return { o, V, notes };
}
const xkSame = (a, b) => a.q === b.q && a.n === b.n && a.ev === b.ev && a.d0 === b.d0 && a.dl === b.dl && (a.m || 'auto') === (b.m || 'auto');
function xkPdlTxt(x, b, o, C) {
  const T = C && C.T ? C.T.n : 'porcie'; if (x.dir === 'sell') return o.dl === 'dap' ? 'Wolimy dostawę pod nasze drzwi — dopłacimy za to.' : o.dl === 'exw' ? 'Mamy własnego spedytora — odbierzemy towar z Waszego magazynu, stąd niższa cena.' : `Najwygodniej będzie nam odebrać towar w terminalu ${esc(T)}.`;
  return o.dl === 'dap' ? 'Dowieziemy pod Wasz magazyn — transport jest w cenie.' : o.dl === 'exw' ? 'Jeśli odbierzecie sami, damy lepszą cenę.' : `Najprościej dla nas: dostawa do terminalu ${esc(T)}, dalej odbieracie sami — taniej.`;
}
function xkWhyP(x, o, C) { // dlaczego taka cena — transport po czyjej stronie
  const u = G[x.g].u; if (!C || !C.ok) return '';
  if (x.dir === 'sell' && C.fi > 0) return ` Transport ${C.R ? `${IMM[C.R.m].ic} ${esc(C.R.via)}` : ''} kosztuje nas ok. ${mL(C.fi / o.q, x.lid)}/${u}.`;
  if (x.dir === 'buy' && C.fi > 0) return ` W cenie jest fracht ${C.R ? `${IMM[C.R.m].ic} ${esc(C.R.via)}` : ''} (ok. ${mL(C.fi / o.q, x.lid)}/${u}).`;
  return '';
}
function xkFirst(s, x, b) { // pierwsza wiadomość firmy
  const sell = x.dir === 'sell', l = LOC[b.flid], P = x.o.p, gn = G[x.g].n.toLowerCase();
  let { o, V, notes } = xkFix(s, x, b, x.o);
  if (V.ok && b.pdl !== o.dl && Math.random() < .45) { const o2 = { ...o, dl: b.pdl }; let V2 = xkVal(x, b, o2); if (!V2.ok && V2.dMin) { o2.d0 = V2.dMin; V2 = xkVal(x, b, o2); } if (V2.ok && (!sell || V2.L > 0)) { o = o2; V = V2; notes.push(xkPdlTxt(x, b, o, V.C)); } }
  const hi = sell ? xPick([`Dzień dobry, tu ${esc(b.fn)} z ${esc(l.n)} (${flag(l.cc)} ${esc(cName(l.cc))}). Interesuje nas Wasz towar: ${gn}.`, `Witam, ${esc(b.fn)}, ${esc(l.n)}. Szukamy dostawcy — ${gn} od Was bardzo nam pasuje.`, `Dzień dobry! ${esc(b.fn)} (${esc(l.n)}, ${esc(cName(l.cc))}). Chętnie kupimy ${gn}.`])
    : xPick([`Dzień dobry, tu ${esc(b.fn)} z ${esc(l.n)} (${flag(l.cc)} ${esc(cName(l.cc))}). Możemy Wam dostarczyć ${gn}.`, `Witam, ${esc(b.fn)}, ${esc(l.n)}. Mamy ${gn} na stanie i chętnie podpiszemy kontrakt.`, `Dzień dobry! ${esc(b.fn)} (${esc(l.n)}, ${esc(cName(l.cc))}) — sprzedamy ${gn}.`]);
  if (!V.ok || (sell && V.L <= 0)) { xkSay(b, 'ai', `${hi} Niestety, ${sell && V.ok ? 'transport zjadłby całą wartość towaru' : `nie damy rady zorganizować dostawy (${esc(V.why)})`}. Może następnym razem!`, null, 'walk'); b.st = 'no'; return; }
  const same = xkSame(o, x.o), inLim = sell ? P <= V.L : P >= V.L;
  if (same && inLim && Math.random() < (sell ? (P <= V.L * .9 ? .65 : .3) : (P >= V.L * 1.1 ? .65 : .3))) { xkSay(b, 'ai', `${hi} Wasze warunki nam odpowiadają — bierzemy bez negocjacji!`, null, 'acc'); xkDeal(s, x, b, x.o); return; }
  let p = xkOff(x, b, V.L); if (same) p = sell ? Math.min(p, P) : Math.max(p, P); p = xkRound(p, x.lid);
  if (same && (sell ? p >= P - 1e-9 : p <= P + 1e-9)) { xkSay(b, 'ai', `${hi} Przyjmujemy Waszą ofertę.`, null, 'acc'); xkDeal(s, x, b, x.o); return; }
  b.o = { ...o, p, T: V.C.T ? V.C.T.id : null }; b.r = 1;
  xkSay(b, 'ai', `${hi} ${notes.join(' ')} ${sell ? 'Możemy zapłacić' : 'Nasza cena to'} ${mL(p, x.lid)}/${G[x.g].u}${same ? '' : ' przy tych warunkach'}.${xkWhyP(x, o, V.C)} ${xPick(['Co Wy na to?', 'Dogadamy się?', 'Czekamy na odpowiedź.', 'Jesteśmy otwarci na rozmowę.'])}`, b.o, 'off');
}
function xkAns(s, x, b) { // firma odpowiada na moją propozycję b.my
  const sell = x.dir === 'sell', my = b.my, P = my.p; b.r++;
  let { o, V, notes } = xkFix(s, x, b, my);
  if (!V.ok || (sell && V.L <= 0)) { xkSay(b, 'ai', `Niestety, nie damy rady (${esc(V.ok ? 'transport zjada całą wartość' : V.why)}). Dziękujemy za rozmowę.`, null, 'walk'); b.st = 'no'; return; }
  const L = V.L, same = xkSame(o, my), inLim = sell ? P <= L : P >= L, cur = xkOff(x, b, L), okNow = sell ? P <= cur : P >= cur, far = sell ? P > L * 1.35 : P < L / 1.35;
  if (same && (okNow || (inLim && Math.random() < .15 + .12 * (b.r - 1)))) { xkSay(b, 'ai', xPick(['Zgoda — przyjmujemy Wasze warunki.', 'Dobrze, umowa stoi!', 'Przyjmujemy. Miło robić z Wami interesy.', 'Niech będzie — podpisujemy.']) + ` Pierwsza partia za ${xDn(my.d0)}.`, null, 'acc'); xkDeal(s, x, b, my); return; }
  if (!inLim && b.fin && same) { if (Math.random() < .65) { xkSay(b, 'ai', xPick(['Niestety, przy takiej cenie nie dojdziemy do porozumienia. Dziękujemy i powodzenia!', 'Musimy zrezygnować — nasz rynek na to nie pozwala.', 'To dla nas za dużo. Kończymy rozmowę, powodzenia.']), null, 'walk'); b.st = 'no'; return; }
    xkSay(b, 'ai', `Podtrzymujemy: ${mL(b.o.p, x.lid)}/${G[x.g].u} — to nasze ostatnie słowo.`, b.o, 'final'); return; }
  if (!inLim) { b.pat -= far ? 2 : 1; if (b.pat <= 0) { b.k = 1; b.fin = 1; } else b.k = Math.min(.95, b.k + b.soft * (1 - b.k) + .05); }
  else b.k = Math.min(1, b.k + b.soft * (1 - b.k) + .12);
  let p = xkOff(x, b, L); if (b.fin) p = sell ? L * .995 : L * 1.005;
  if (same) { p = sell ? Math.min(p, P) : Math.max(p, P); if (inLim && !b.fin) p = (p + P) / 2; }
  p = xkRound(p, x.lid);
  if (same && (sell ? p >= P - 1e-9 : p <= P + 1e-9)) { xkSay(b, 'ai', 'Zgoda — przyjmujemy Wasze warunki.', null, 'acc'); xkDeal(s, x, b, my); return; }
  const up = sell ? 'podnieść' : 'zejść', pt = `${mL(p, x.lid)}/${G[x.g].u}`;
  const tx = b.fin ? `To nasza ostatnia propozycja: ${pt}. ${sell ? 'Wyżej' : 'Niżej'} nie pójdziemy.` : xPick([`Możemy ${up} do ${pt}.`, `Spotkajmy się bliżej środka: ${pt}.`, `Zarząd zgodzi się na ${pt}.`, `Ok, ${pt} — to już blisko naszej granicy.`]);
  b.o = { ...o, p, T: V.C.T ? V.C.T.id : null };
  xkSay(b, 'ai', `${far ? (sell ? 'To grubo powyżej tego, co płacimy na rynku. ' : 'To dużo poniżej naszych kosztów. ') : ''}${notes.join(' ')} ${tx}${same ? '' : xkWhyP(x, o, V.C)}`.trim(), b.o, b.fin ? 'final' : 'off');
}
function xkDeal(s, x, b, o) { // umowa zawarta
  const C = xkCost(x, b.flid, o), m = C.R ? C.R.m : o.m === 'auto' ? 'road' : o.m;
  x.st = 'on'; b.st = 'deal'; b.due = null;
  x.deal = { p: o.p, q: o.q, n: o.n, ev: o.ev, d0: o.d0, dl: o.dl, m, T: C.T ? C.T.id : null, fid: b.fid, flid: b.flid, fn: b.fn, cc: b.cc, bid: b.id, t0: s.clock, b: [] };
  xkSay(b, 'sys', `✅ Umowa zawarta: ${xkTT(x, { ...o, m })}`, null, 'deal');
  for (const y of x.bids) if (y !== b && y.st === 'talk') { y.st = 'gone'; y.due = null; xkSay(y, 'sys', 'Kontrakt zawarty z inną firmą — rozmowa zakończona.'); }
  if (x.doc) { const k = KT.find(z => z.id === x.doc); if (!k || k.st === 'open') ktSettle(x.doc); x.doc = null; }
  addNews(s, `🤝 Umowa: ${x.dir === 'sell' ? 'sprzedaż' : 'zakup'} ${G[x.g].n} — ${b.fn} (${LOC[b.flid].n}, ${cName(b.cc)}): ${uq(o.q, x.g)} × ${o.n}, ${mL(o.p, x.lid)}/${G[x.g].u}`);
  if (S === s) toast(`🤝 Umowa z ${b.fn}`);
}
function xkSrc(L, x) { const g = x.g; return stores(L).filter(st => st.k === 'm' || st.k === 'y' || (st.k === 'b' && B[st.o.t] && B[st.o.t].out[g])).sort((a, b) => (b.id === x.sid) - (a.id === x.sid)); }
function xkRun(s, x) { // partie kontraktu: wysyłka, dotarcie, zapłata, kary
  const D = x.deal, g = x.g; if (!D || !G[g]) return false; let ch = false; D.b = D.b || [];
  for (let i = 0; i < D.n; i++) {
    const Ti = D.t0 + (D.d0 + i * D.ev) * DAY, bt = D.b[i] || (D.b[i] = { st: 'wait' });
    if (bt.st === 'wait') {
      const C = xkCost(x, D.flid, D), Td = Ti - (C.ok && D.dl !== 'exw' ? C.h : 0) * HOUR;
      if (x.dir === 'sell') {
        const L = s.L[x.lid], av = L ? xkSrc(L, x).reduce((a, st) => a + (st.inv[g] || 0), 0) : 0;
        if (!bt.w && s.clock >= Td - 12 * HOUR && s.clock < Td && av < D.q - 1e-6) { bt.w = 1; addNews(s, `⚠️ Za ${durTxt(Td - s.clock)} wysyłka do ${D.fn}: potrzeba ${uq(D.q, g)} ${G[g].n}, w ${LOC[x.lid].n} jest ${uq(av, g)}`); if (S === s) toast(`⚠️ Brakuje towaru na eksport do ${D.fn}`); ch = true; }
        if (s.clock < Td) continue;
        const want = xkWant(x, L); let got = 0; if (L) for (const st of xkSrc(L, x)) { const need = want - got; if (need <= 1e-9) break; const tk = qI(g, Math.min(st.inv[g] || 0, need)); if (tk > 1e-9) got += takeSt(L, st.id, g, tk, `kontrakt → ${D.fn}`); }
        got = Math.min(want, got); const pay = got > 0 && C.ok ? C.me * got / D.q : 0; if (pay > 0) { payC(s, curOf(x.lid), pay); fin(s, 'eksp', -pay); }
        Object.assign(bt, { st: 'go', q: got, t1: Ti, c: pay });
        addNews(s, got < D.q - 1e-6 ? `⚠️ Kontrakt ${D.fn}: wysłano tylko ${uq(got, g)} z ${uq(D.q, g)} ${G[g].n} — zabrakło towaru` : `📤 Partia ${i + 1}/${D.n} dla ${D.fn}: ${uq(got, g)} ${G[g].n}${got > D.q + 1e-6 ? ` (+${uq(got - D.q, g)} ponad umowę)` : ''}${D.dl === 'exw' ? ' — kupiec odebrał z magazynu' : ` — ${IMM[D.m] ? IMM[D.m].ic : '🚚'} dotrze za ${durTxt(Ti - s.clock)}`}`); ch = true;
      } else {
        if (s.clock < Td) continue;
        const cost = D.p * D.q;
        if (!canC(s, curOf(x.lid), cost)) { const pen = cost * .1; payC(s, curOf(x.lid), pen); fin(s, 'kary', -pen); Object.assign(bt, { st: 'miss', q: 0, t1: Ti });
          addNews(s, `❌ Kontrakt ${D.fn}: za mało ${curOf(x.lid)} na partię ${i + 1} (${mL(cost, x.lid)}) — przepadła, kara ${mL(pen, x.lid)}`); ch = true; continue; }
        payC(s, curOf(x.lid), cost); fin(s, 'zak', -cost); fq(s, 3, g, D.q); pxAdd(s, g, 'b', cost, D.q);
        const f = firmById(D.flid, D.fid); if (f) { const fm = (s.fm = s.fm || {})[f.id] || (s.fm[f.id] = {}); fm[g] = (fm[g] || 0) - D.q; mkAdd(f, g, -D.q); }
        const to = D.dl === 'exw' ? D.flid : D.dl === 'term' ? (D.T || (C.T && C.T.id) || x.lid) : x.lid;
        (s.imp = s.imp || []).push({ id: 'im' + s.nid++, g, q: D.q, left: D.q, m: D.dl === 'exw' ? 'road' : D.m, from: D.flid, fn: `${D.fn}${D.dl === 'exw' ? ' — odbiór u sprzedawcy' : ' (kontrakt)'}`, to, mid: D.dl === 'dap' ? x.sid : null, dap: D.dl === 'dap' ? 1 : 0, xo: D.dl === 'exw' ? 1 : 0, t0: s.clock, t1: Math.max(s.clock, Ti), st: 'go', tot: cost, xk: x.id, cur: curOf(x.lid) });
        Object.assign(bt, { st: 'go', q: D.q, t1: Ti, c: cost });
        addNews(s, `📥 Partia ${i + 1}/${D.n} od ${D.fn}: zapłacono ${mL(cost, x.lid)} — ${D.dl === 'exw' ? `gotowa do odbioru w ${LOC[D.flid].n}` : D.dl === 'term' ? `dotrze do terminalu ${LOC[to] ? LOC[to].n : ''} za ${durTxt(Ti - s.clock)}` : `dotrze do magazynu za ${durTxt(Ti - s.clock)}`}`); ch = true;
      }
    } else if (bt.st === 'go' && s.clock >= bt.t1) {
      if (x.dir === 'sell') {
        const miss = Math.max(0, D.q - (bt.q || 0)), rev = (bt.q || 0) * D.p * (1 - taxOf(x.lid));
        if (rev > 0) { earnC(s, curOf(x.lid), rev); fin(s, 'sprz', rev); fq(s, 2, g, bt.q); pxAdd(s, g, 's', rev, bt.q); }
        let pen = 0; if (miss > 1e-6) { pen = miss * D.p * .25; payC(s, curOf(x.lid), pen); fin(s, 'kary', -pen); }
        bt.st = miss > 1e-6 ? (bt.q > 0 ? 'part' : 'miss') : 'ok'; bt.rev = rev;
        { const f = firmById(D.flid, D.fid); if (f && bt.q > 0) { const fm = (s.fm = s.fm || {})[f.id] || (s.fm[f.id] = {}); fm[g] = (fm[g] || 0) + bt.q; mkAdd(f, g, bt.q); } } // u kupca towaru przybywa — następne oferty niższe
        addNews(s, `💰 ${D.fn} zapłacił ${mL(rev, x.lid)} za partię ${i + 1}/${D.n}${pen ? ` · kara za brak ${uq(miss, g)}: ${mL(pen, x.lid)}` : ''}`);
      } else bt.st = 'ok';
      ch = true;
    }
  }
  if (D.b.length >= D.n && D.b.every(z => z.st !== 'wait' && z.st !== 'go')) { x.st = 'done'; x.te = s.clock; addNews(s, `🤝 Kontrakt z ${D.fn} zakończony (${G[g].n})`); ch = true; }
  return ch;
}
function xkTick(s) { // co sekundę: firmy odpowiadają, partie jadą; zwraca true, gdy coś się zmieniło
  if (!s.xk || !s.xk.length) return false; let ch = false;
  for (const x of s.xk) {
    if (!G[x.g] || !LOC[x.lid]) continue;
    if (x.st === 'open') {
      while (x.nx && s.clock >= x.nx && x.ci < (x.cand || []).length && x.bids.filter(b => b.st === 'talk').length < 4 && x.bids.length < 6) { xkArrive(s, x); ch = true; }
      for (const b of x.bids) if (b.due && s.clock >= b.due && x.st === 'open') { b.due = null; const n0 = b.msgs.length; if (b.pend === 'open') xkFirst(s, x, b); else xkAns(s, x, b); ch = true;
        const m = b.msgs[b.msgs.length - 1]; if (S === s && b.msgs.length > n0 && m && m.w === 'ai' && !(ui.xc && ui.xc[0] === x.id && ui.xc[1] === b.id && !$('modal').hidden)) toast(`💬 ${b.fn}: ${String(m.x).replace(/<[^>]+>/g, '').slice(0, 60)}…`); }
      if (x.st === 'open' && x.doc) { const k = KT.find(z => z.id === x.doc); if (k && k.st !== 'open') { x.st = 'end'; x.te = s.clock; for (const b of x.bids) if (b.st === 'talk') { b.st = 'gone'; b.due = null; xkSay(b, 'sys', `Kontrakt przyjął gracz ${esc(k.takerName || '')} — rozmowa zakończona.`); } addNews(s, `📄 Twoje zlecenie ${G[x.g].n} przyjął gracz — rozmowy z firmami zakończone`); ch = true; } }
      if (x.st === 'open' && s.clock - x.t > 2 * DAY && !x.bids.some(b => b.st === 'talk' && b.due)) { x.st = 'end'; x.te = s.clock; for (const b of x.bids) if (b.st === 'talk') { b.st = 'gone'; xkSay(b, 'sys', 'Oferta wygasła po 2 dniach.'); } if (x.doc) { ktSettle(x.doc); x.doc = null; } ch = true; }
    } else if (x.st === 'on') ch = xkRun(s, x) || ch;
  }
  const n0 = s.xk.length; s.xk = s.xk.filter(x => !((x.st === 'done' || x.st === 'end') && s.clock - (x.te || x.t) > 3 * DAY)); if (s.xk.length !== n0) ch = true;
  return ch;
}
// ----- widoki: lista, strona kontraktu, czat, nowa oferta -----
const xkUn = () => (S.xk || []).reduce((a, x) => a + x.bids.reduce((c, b) => c + (b.u || 0), 0), 0);
function xkCard(x) {
  const g = x.g, D = x.deal, o = D || x.o, un = x.bids.reduce((a, b) => a + (b.u || 0), 0), tk = x.bids.filter(b => b.st === 'talk').length, ty = x.bids.some(b => b.due && b.st === 'talk');
  let st = '';
  if (x.st === 'open') { const best = x.bids.filter(b => b.st === 'talk' && b.o).sort((a, b) => x.dir === 'sell' ? b.o.p - a.o.p : a.o.p - b.o.p)[0];
    st = x.bids.length ? `${tk} ${pl(tk, 'firma', 'firmy', 'firm')} w rozmowie${best ? ` · najlepiej ${mL(best.o.p, x.lid)}` : ''}${ty ? ' · ✍️ ktoś pisze…' : ''}` : '⏳ firmy czytają ofertę…'; }
  else if (x.st === 'on') { const i = D.b.findIndex(z => z.st === 'wait' || z.st === 'go'), bt = D.b[i], Ti = D.t0 + (D.d0 + Math.max(0, i) * D.ev) * DAY;
    st = `${flag(D.cc)} ${esc(D.fn)} · partia ${i < 0 ? D.n : i + 1}/${D.n}${bt ? bt.st === 'go' ? ` w drodze, ${durTxt(Ti - S.clock)}` : ` za ${durTxt(Ti - S.clock)}` : ''}`; }
  else st = x.st === 'done' ? `✅ zakończony · ${esc(D ? D.fn : '')}` : 'zamknięty';
  return `<button class="xkC ${un ? 'un' : ''} ${x.st}" data-a="xkOpen" data-id="${x.id}"><span class="vI">${x.dir === 'sell' ? '📤' : '📥'}</span><span class="vT"><span class="vN"><b>${x.dir === 'sell' ? 'Sprzedam' : 'Kupię'}: ${G[g].n}</b><em>${uq(o.q, g)} × ${o.n}</em></span><small>${st}</small></span>
    <span class="vE"><b>${mL(o.p, x.lid)}</b>${un ? `<i class="xkDot">${un}</i>` : '<i>›</i>'}</span></button>`;
}
function xkSec() { // Rynek › Kontrakty: Twoje kontrakty z firmami
  const L = (S.xk || []).slice().sort((a, b) => (b.st === 'open' || b.st === 'on') - (a.st === 'open' || a.st === 'on') || b.t - a.t);
  return `<div class="xkTop"><b>🤝 Kontrakty z firmami</b><small>Wystaw ofertę — firmy z całego świata odpowiedzą, a cenę, ilość, terminy i dostawę ustalicie na czacie.</small>
    <div class="xkNew"><button class="btn p" data-a="xkNew" data-v="sell"><b>📤 Sprzedam</b><small>też eksport</small></button><button class="btn" data-a="xkNew" data-v="buy"><b>📥 Kupię</b><small>od firm${USER && DB ? ' i graczy' : ''}</small></button></div></div>${L.map(xkCard).join('')}`;
}
function xkTerms(x, o, D) { // tabelka warunków
  const g = x.g, d = XDL[x.dir][o.dl];
  return `<div class="xkT">${[['Cena', `<b>${mL(o.p, x.lid)}</b>/${G[g].u}`], ['Partia', uq(o.q, g)], ['Partie', o.n > 1 ? `${o.n} co ${xDn(o.ev)}` : '1'], ['Pierwsza', `za ${xDn(o.d0)}`], ['Dostawa', `${d[0]} ${d[1]}`], [x.dir === 'sell' && o.dl === 'exw' ? 'Transport kupca' : x.dir === 'buy' && o.dl !== 'exw' ? 'Transport sprzedawcy' : 'Transport', o.m && o.m !== 'auto' && IMM[o.m] ? `${IMM[o.m].ic} ${IMM[o.m].n}` : '⚡ najtaniej'],
    ['Razem', `${uq(o.q * o.n, g)} · ${mL(o.p * o.q * o.n, x.lid)}`]].map(([a, b]) => `<span><i>${a}</i>${b}</span>`).join('')}</div>`;
}
function xbRow(x, b) {
  const l = LOC[b.flid], m = b.msgs[b.msgs.length - 1], last = b.due && b.st === 'talk' ? '✍️ pisze…' : m ? String(m.x).replace(/<[^>]+>/g, '').slice(0, 90) : '';
  const dv = b.o ? Math.round((b.o.p / x.o.p - 1) * 100) : 0, lab = b.st === 'no' ? 'zrezygnowała' : b.st === 'gone' ? 'zakończona' : b.st === 'deal' ? '✅ umowa' : '';
  return `<button class="xbR ${b.st} ${b.u ? 'un' : ''}" data-a="xcOpen" data-id="${x.id}" data-b="${b.id}"><span class="xbF">${flag(b.cc)}</span><span class="vT"><span class="vN"><b>${esc(b.fn)}</b></span><small><b>${esc(l ? l.n : '?')}</b>${lab ? ` · <b>${lab}</b>` : ''} · ${esc(last)}</small></span>
    <span class="vE">${b.o && b.st === 'talk' ? `<b>${mL(b.o.p, x.lid)}</b><small class="${(x.dir === 'sell' ? dv >= 0 : dv <= 0) ? 'pos' : 'neg'}">${dv > 0 ? '+' : ''}${dv}%</small>` : ''}${b.u ? `<i class="xkDot">${b.u}</i>` : '<i>›</i>'}</span></button>`;
}
function xkPageHtml() {
  const x = (S.xk || []).find(y => y.id === ui.xp); if (!x || !G[x.g]) return ''; const g = x.g, D = x.deal, st = stById(S.L[x.lid], x.sid);
  let h = `<div class="sheet xkS"><div class="row"><span class="grow mut small">Kontrakt z firmami · ${x.dir === 'sell' ? 'sprzedaż' : 'zakup'}</span><button class="btn s" data-a="close">Zamknij</button></div>
    <div class="ktHero"><span>${gIc(g)}</span><div><b>${x.dir === 'sell' ? 'Sprzedam' : 'Kupię'}: ${G[g].n}</b><small>${x.dir === 'sell' ? 'z' : 'do'}: ${esc(st ? st.n : 'magazyn')} (${esc(LOC[x.lid].n)})</small></div></div>`;
  if (x.st === 'open' || (x.st === 'end' && !D)) {
    h += `<div class="vSecH">Twoja oferta</div>${xkTerms(x, x.o)}`;
    const bs = x.bids.slice().sort((a, b) => (b.st === 'talk') - (a.st === 'talk') || (b.u || 0) - (a.u || 0));
    h += `<div class="vSecH">Firmy<span>${x.bids.length}</span>${x.sc === 'abroad' ? '<em class="grow">tylko inne kontynenty</em>' : x.sc === 'land' ? '<em class="grow">Twój ląd</em>' : '<em class="grow">cały świat</em>'}</div>`;
    h += bs.length ? bs.map(b => xbRow(x, b)).join('') : `<div class="card mut small">⏳ Firmy czytają Twoją ofertę — pierwsze odpowiedzi w ciągu minuty. Dostaniesz powiadomienie.</div>`;
    if (x.doc) h += `<div class="bzNote ai">👤 Oferta wisi też na kontrakty.xyx — gdy dogadasz się z firmą, zniknie stamtąd, a zablokowane pieniądze wrócą.</div>`;
    if (x.st === 'open') h += `<div class="btns" style="margin-top:10px"><button class="btn" data-a="xkDel" data-id="${x.id}">${ui.xkArm === x.id ? 'Na pewno wycofać?' : 'Wycofaj ofertę'}</button></div>`;
  } else {
    const b = x.bids.find(y => y.id === D.bid);
    const C = xkCost(x, D.flid, D), hS = C.ok && D.dl !== 'exw' ? C.h : 0, cov = x.dir === 'sell' ? xkCover(x) : {};
    h += `<div class="vSecH">Umowa z: ${flag(D.cc)} ${esc(D.fn)} <em class="grow">${esc(LOC[D.flid] ? LOC[D.flid].n : '')}</em></div>`;
    if (x.st === 'on') h += xkTodo(x, C) + (x.dir === 'sell' ? xkTkBox(x) : '');
    h += xkTerms(x, D);
    h += `<div class="vSecH">Partie</div><div class="xkBs">${Array.from({ length: D.n }, (_, i) => { const bt = D.b[i] || { st: 'wait' }, Ti = D.t0 + (D.d0 + i * D.ev) * DAY, Td = Ti - hS * HOUR, cv = cov[i];
      const t = bt.st === 'wait' ? (x.dir === 'sell' ? `${D.dl === 'exw' ? 'odbiór z magazynu' : 'wysyłka'} za ${durTxt(Td - S.clock)}${cv ? cv.ok ? ' · <span class="pos">✓ towar jest</span>' : ` · <span class="neg">brakuje ${uq(cv.miss, g)}</span>` : ''}` : `${D.dl === 'exw' ? 'gotowa u sprzedawcy' : 'sprzedawca wysyła'} za ${durTxt(Td - S.clock)}`) : bt.st === 'go' ? (x.dir === 'sell' ? `w drodze — ${uq(bt.q, g)}, zapłata za ${durTxt(Ti - S.clock)}` : `w drodze — ${uq(bt.q, g)}, dotrze za ${durTxt(Ti - S.clock)}`) : bt.st === 'ok' ? (x.dir === 'sell' ? `✅ ${uq(bt.q, g)} · ${mL(bt.rev || 0, x.lid)}` : `✅ ${uq(bt.q, g)} dostarczone`) : bt.st === 'part' ? `⚠️ tylko ${uq(bt.q, g)} · kara` : bt.st === 'cut' ? '✂️ anulowana' : '❌ przepadła';
      return `<div class="xkB ${bt.st}"><b>${i + 1}</b><span>${t}</span></div>`; }).join('')}</div>`;
    h += `<div class="btns" style="margin-top:10px">${b ? `<button class="btn" data-a="xcOpen" data-id="${x.id}" data-b="${b.id}">💬 Rozmowa</button>` : ''}${x.st === 'on' ? `<button class="btn" data-a="xkDrop" data-id="${x.id}">${ui.xkArm === x.id ? `Zerwać? Kara ${mL(xkPen(x), x.lid)}` : 'Zerwij umowę'}</button>` : ''}</div>`;
  }
  return h + '</div>';
}
const XK_CAP = 3; // kupiec weźmie najwyżej 3× partię z umowy na raz
function xkWant(x, L) { // ile oddać przy odbiorze/wysyłce: według umowy, wszystko z magazynu albo wpisana ilość (nie mniej niż partia, najwyżej 3×)
  const D = x.deal, g = x.g, cap = D.q * XK_CAP;
  if (D.tk === 'all') { const st = L && stById(L, x.sid); return qI(g, Math.min(cap, Math.max(D.q, st ? st.inv[g] || 0 : 0))); }
  if (D.tk === 'fix') return qI(g, clamp(+D.tkq || D.q, D.q, cap));
  return D.q;
}
function xkTkBox(x) { // ustawienie: ile oddać przy każdym odbiorze
  const D = x.deal, g = x.g, L = S.L[x.lid], st = L && stById(L, x.sid), tk = D.tk || 'deal', w = xkWant(x, L);
  return `<label class="f" style="margin-top:4px">Ile oddać przy ${D.dl === 'exw' ? 'odbiorze' : 'wysyłce'}?</label>
    <div class="seg3 xkTk">${[['deal', `Wg umowy`, uq(D.q, g)], ['all', 'Wszystko z magazynu', st ? uq(st.inv[g] || 0, g) : '—'], ['fix', 'Ile wpiszę', '']].map(([v, n, d]) => `<button class="${tk === v ? 'on' : ''}" data-a="xkTk" data-id="${x.id}" data-v="${v}">${n}${d ? `<small>${d}</small>` : ''}</button>`).join('')}</div>
    ${tk === 'fix' ? `<div class="row" style="gap:8px;margin-top:6px"><input type="number" inputmode="decimal" min="${D.q}" max="${D.q * XK_CAP}" step="any" data-in="xkTkQ" data-id="${x.id}" value="${+(+(D.tkq || D.q)).toFixed(3)}" style="flex:1"><span class="mut small">${G[g].u} na raz</span></div>` : ''}
    <div class="mut small" style="margin:4px 2px 8px">${tk === 'deal' ? `Kupiec bierze dokładnie ${uq(D.q, g)}.` : `Teraz oddasz ${uq(w, g)} — nadwyżkę kupiec płaci po cenie z umowy, ${mL(D.p, x.lid)}/${G[g].u} (na raz od ${uq(D.q, g)} do ${uq(D.q * XK_CAP, g)}). Pilnuj, żeby zostało na kolejne partie — brak to kara.`}</div>`;
}
function xkCover(x) { // czy obecny zapas w mieście wystarczy na kolejne partie — liczone razem ze wszystkimi kontraktami sprzedaży tego towaru z tej miejscowości
  const g = x.g, L = S.L[x.lid]; if (!L) return {}; let av = xkSrc(L, x).reduce((a, z) => a + (z.inv[g] || 0), 0); const ev = [];
  for (const y of S.xk || []) { if (y.dir !== 'sell' || y.st !== 'on' || y.g !== g || y.lid !== x.lid || !y.deal) continue; const D = y.deal, C = xkCost(y, D.flid, D), hS = C.ok && D.dl !== 'exw' ? C.h : 0;
    for (let i = 0; i < D.n; i++) { const bt = D.b[i]; if (bt && bt.st !== 'wait') continue; ev.push({ y, i, t: D.t0 + (D.d0 + i * D.ev) * DAY - hS * HOUR, q: D.q }); } }
  ev.sort((a, b) => a.t - b.t); const r = {};
  for (const e of ev) { const ok = av >= e.q - 1e-6, miss = Math.max(0, e.q - av); av = Math.max(0, av - e.q); if (e.y === x) r[e.i] = { ok, miss }; }
  return r;
}
function xkTodo(x, C) { // co gracz ma zrobić — jasno, na górze umowy
  const D = x.deal, g = x.g, st = stById(S.L[x.lid], x.sid), sn = `${esc(st ? st.n : 'magazyn')} (${esc(LOC[x.lid].n)})`, city = LOC[D.flid] ? esc(LOC[D.flid].n) : '';
  if (x.dir === 'buy') return `<div class="xkDo">${D.dl === 'dap' ? `🚚 Nic nie robisz — sprzedawca dowiezie towar do: <b>${sn}</b>. Pilnuj tylko pieniędzy na koncie w dniu wysyłki (${mL(D.p * D.q, x.lid)} za partię).`
    : `🚛 Towar ${D.dl === 'exw' ? `czeka u sprzedawcy w <b>${city}</b>` : `przyjdzie do terminalu <b>${esc(C.T ? C.T.n : '')}</b>`} — odbierz go swoimi ciężarówkami: Transport → Przywóz (2 doby za darmo, potem składowe). Płacisz ${mL(D.p * D.q, x.lid)} za partię przy wysyłce.`}</div>`;
  const L = S.L[x.lid], av = L ? xkSrc(L, x).reduce((a, z) => a + (z.inv[g] || 0), 0) : 0, cv = xkCover(x), nx = Object.keys(cv).map(Number).sort((a, b) => a - b)[0], c0 = nx != null ? cv[nx] : null;
  const how = D.dl === 'exw' ? `📦 <b>Nic nie wysyłasz</b> — kupiec sam przyjedzie po towar do: <b>${sn}</b>.`
    : D.dl === 'term' ? `📦 <b>Nic nie wieziesz sam</b> — w dniu wysyłki przewoźnik zabierze towar z: <b>${sn}</b> i zawiezie do terminalu ${esc(C.T ? C.T.n : '')} (płacisz ok. ${mL(C.me || 0, x.lid)} za partię), dalej transport kupca.`
    : `📦 <b>Nic nie wieziesz sam</b> — przewoźnik zabierze towar z: <b>${sn}</b> ${durTxt((C.h || 0) * HOUR)} przed terminem i dowiezie do kupca w ${city} (płacisz ok. ${mL(C.me || 0, x.lid)} za partię z cłem).`;
  return `<div class="xkDo ${c0 && !c0.ok ? 'bad' : ''}">${how}<div style="margin-top:6px">Twoja rola: w chwili ${D.dl === 'exw' ? 'odbioru' : 'wysyłki'} musi być <b>${uq(D.q, g)}</b> w ${esc(LOC[x.lid].n)} — gra bierze najpierw z tego magazynu, potem z innych magazynów, placu i zakładów, które to produkują. Teraz jest <b>${uq(av, g)}</b>${c0 ? c0.ok ? ' — <span class="pos">na najbliższą partię wystarczy</span>' : ` — <span class="neg">na najbliższą partię brakuje ${uq(c0.miss, g)}</span>` : ''}. Brak = kara 25% wartości braku.</div></div>`;
}
const xkPen = x => { const D = x.deal; if (!D) return 0; const left = D.n - D.b.filter(z => z.st !== 'wait').length; return left * D.q * D.p * .1; };
function xkPageRef() { const m = $('modal'); if (!m.hidden && m.querySelector('.xkS')) { const html = xkPageHtml(); morph(m, html); ui.xH = html; } }
function xkPage(id) { ui.xp = id; ui.xc = null; const m = $('modal'); m.hidden = false; ui.xH = xkPageHtml(); m.innerHTML = ui.xH; if (!ui.xH) m.hidden = true; }
function xfEst(x, b, o) { // co z tego wyjdzie: Twoje koszty i wynik
  if (!b) return ''; const C = xkCost(x, b.flid, o), g = x.g, u = G[g].u;
  if (!C.ok) return `<div class="warn">${esc(C.why)}</div>`;
  const dm = xkDmin(x, o, C), R = C.R, tr = R ? `${IMM[R.m] ? IMM[R.m].ic : ''} ${esc(R.via)} · ${durTxt(R.h * HOUR)}` : '';
  let h = `<div class="xfE">`;
  if (x.dir === 'sell') { const gross = o.p * o.q, tax = gross * taxOf(x.lid), net = gross - tax - C.me, loc = mkSellP(x.lid, g) * o.q;
    h += `<div class="v2Mr"><span>Za partię: ${uq(o.q, g)} × ${mL(o.p, x.lid)}</span><b>${mL(gross, x.lid)}</b></div>${C.me > 0 ? `<div class="v2Mr"><span>Twój transport${C.T ? ` do ${esc(C.T.n)}` : ''}${o.dl === 'dap' ? ' i cło' : ''}</span><b class="neg">−${mL(C.me, x.lid)}</b></div>` : ''}
      <div class="v2Mr"><span>Podatek ${Math.round(taxOf(x.lid) * 100)}%</span><b class="neg">−${mL(tax, x.lid)}</b></div><div class="v2Mr" style="border-top:1px solid var(--line);padding-top:6px"><span><b>Na rękę</b> za partię · razem ×${o.n}</span><b class="${net > loc ? 'pos' : ''}">${mL(net, x.lid)} · ${mL(net * o.n, x.lid)}</b></div>
      <div class="mut small">Na rynku u siebie: ok. ${mL(loc, x.lid)} za partię${C.fi > 0 ? ` · transport kupca: ${tr}` : tr ? ` · ${tr}` : ''}</div>`; }
  else { const cost = o.p * o.q, own = C.own ? C.me : 0, loc = mkBuyP(x.lid, g) * o.q;
    h += `<div class="v2Mr"><span>Za partię: ${uq(o.q, g)} × ${mL(o.p, x.lid)}</span><b>${mL(cost, x.lid)}</b></div>${own > 0 ? `<div class="v2Mr"><span>Twój odbiór ciężarówkami (szac.)</span><b class="neg">~${mL(own, x.lid)}</b></div>` : ''}
      <div class="v2Mr" style="border-top:1px solid var(--line);padding-top:6px"><span><b>Razem</b> za partię · ×${o.n}</span><b class="${cost + own < loc ? 'pos' : ''}">${mL(cost + own, x.lid)} · ${mL((cost + own) * o.n, x.lid)}</b></div>
      <div class="mut small">Kupując u siebie: ok. ${mL(loc, x.lid)} za partię${C.fi > 0 ? ` · ${tr}` : ''}</div>`; }
  if (o.d0 < dm) h += `<div class="warn" style="margin-top:6px">Pierwsza partia najwcześniej za ${xDn(dm)} (transport).</div>`;
  return h + '</div>';
}
function xfForm(x, b) { // kontroferta
  const F = ui.xf, c = curOf(x.lid), u = G[x.g].u, mid = b.o ? (b.o.p + (b.my ? b.my.p : x.o.p)) / 2 : 0;
  const chips = [b.o ? ['ich', b.o.p] : null, b.o ? ['środek', xkRound(mid, x.lid)] : null, ['moja', b.my ? b.my.p : x.o.p]].filter(Boolean);
  const sel = (k, a, b2, f) => `<select data-in="xf" data-k="${k}">${Array.from({ length: b2 - a + 1 }, (_, i) => a + i).map(v => `<option value="${v}" ${v === +F[k] ? 'selected' : ''}>${f ? f(v) : v}</option>`).join('')}</select>`;
  return `<div class="xf"><label class="f">Cena za ${u} (${c})</label><input type="number" inputmode="decimal" min="0" step="any" data-in="xf" data-k="p" value="${esc(F.pv)}">
    <div class="chips xfC">${chips.map(([n, v]) => `<button data-a="xfP" data-v="${v}">${n}: ${mL(v, x.lid)}</button>`).join('')}</div>
    <div class="grid2"><div><label class="f">Partia (${u})</label><input type="number" inputmode="decimal" min="0" step="any" data-in="xf" data-k="q" value="${+(+F.q).toFixed(3)}"></div><div><label class="f">Ile partii</label>${sel('n', 1, 12)}</div>
      <div><label class="f">Co ile dni</label>${sel('ev', 1, 14)}</div><div><label class="f">Pierwsza za (dni)</label>${sel('d0', 1, 21)}</div></div>
    <label class="f">Dostawa</label><div class="xfDl">${['exw', 'term', 'dap'].map(k => `<button class="${F.dl === k ? 'on' : ''}" data-a="xfDl" data-v="${k}"><i>${XDL[x.dir][k][0]}</i><b>${XDL[x.dir][k][1]}</b></button>`).join('')}</div>
    <div class="mut small" style="margin:4px 2px 0">${XDL[x.dir][F.dl][2]}</div>
    <label class="f">Transport</label><select data-in="xf" data-k="m">${XM.map(([k, n]) => `<option value="${k}" ${F.m === k ? 'selected' : ''}>${n}</option>`).join('')}</select>
    <div id="xfEst">${xfEst(x, b, xfO(x))}</div><button class="btn p" style="width:100%;margin-top:8px;min-height:46px" data-a="xcSend">Wyślij propozycję</button></div>`;
}
function xfO(x) { const F = ui.xf, c = curOf(x.lid); return { p: (+String(F.pv).replace(',', '.') || 0) / rate(c), q: qI(x.g, Math.max(0, +String(F.q).replace(',', '.') || 0)), n: +F.n, ev: +F.ev, d0: +F.d0, dl: F.dl, m: F.m }; }
function xcHtml() {
  const [xid, bid] = ui.xc || [], x = (S.xk || []).find(y => y.id === xid), b = x && x.bids.find(y => y.id === bid); if (!b || !G[x.g]) return '';
  b.u = 0; const l = LOC[b.flid], me = LOC[x.lid], k = Math.round(gcL(me, l)), fo = b.o, mo = b.my || x.o;
  const row = (n, a, c) => `<span><i>${n}</i><b>${a}</b><b class="${a !== c ? 'd' : ''}">${c}</b></span>`, T = o => o ? o : null;
  const fv = (o, f) => o ? f(o) : '—';
  let h = `<div class="sheet xcS"><div class="row xcHd"><button class="btn s" data-a="xkOpen" data-id="${x.id}">‹</button><span class="xcAv">${flag(b.cc)}</span><div class="grow"><b>${esc(b.fn)}</b><small>${esc(l.n)}, ${esc(cName(l.cc))}${CN[l.c] && CN[l.c].n !== cName(l.cc) ? ` · ${esc(CN[l.c].n)}` : ''} · ${kmTxt(k)} od ${esc(me.n)}</small></div><button class="btn s" data-a="close">✕</button></div>
    <div class="xcTb"><span class="xcTh"><i></i><b>Ty</b><b>Firma</b></span>${[['Cena', o => `${mL(o.p, x.lid)}`], ['Partia', o => uq(o.q, x.g)], ['Partie', o => o.n > 1 ? `${o.n} co ${o.ev} d` : '1'], ['Pierwsza', o => `za ${o.d0} d`], ['Dostawa', o => `${XDL[x.dir][o.dl][0]} ${XDL[x.dir][o.dl][1]}`], ['Transport', o => o.m && o.m !== 'auto' && IMM[o.m] ? IMM[o.m].ic + ' ' + IMM[o.m].n.split(' ')[0] : '⚡ najtaniej']].map(([n, f]) => row(n, fv(mo, f), fv(fo, f))).join('')}</div>
    <div class="xcM">${b.msgs.map(m => m.w === 'sys' ? `<div class="xm sys"><span>${m.x}</span></div>` : `<div class="xm ${m.w}"><div class="xb">${m.x}${m.o && m.w === 'me' ? '' : ''}</div><small>${new Date(m.t).toTimeString().slice(0, 5)}</small></div>`).join('')}
      ${b.due && b.st === 'talk' ? `<div class="xm ai"><div class="xb xty"><i></i><i></i><i></i></div></div>` : ''}</div>`;
  if (b.st !== 'talk') h += `<div class="xcEnd">${b.st === 'deal' ? `✅ Umowa zawarta — <button class="lnk" data-a="xkOpen" data-id="${x.id}">szczegóły i partie ›</button>` : b.st === 'no' ? 'Firma zakończyła rozmowę.' : 'Rozmowa zakończona.'}</div>`;
  else if (b.due) h += `<div class="xcEnd">✍️ ${esc(b.fn)} pisze odpowiedź…</div>`;
  else { h += `<div class="xcAct">${fo ? `<button class="btn p" data-a="xcAcc">✓ Przyjmuję</button>` : ''}<button class="btn ${ui.xfo ? 'on' : ''}" data-a="xcFo">↔ Kontroferta</button><button class="btn" data-a="xcEnd" title="Zakończ rozmowę">✕</button></div>`;
    if (fo && !ui.xfo) h += `<div class="mut small" style="margin:6px 2px">${xfEst(x, b, fo).replace(/<div class="warn"[^]*?<\/div>/, '')}</div>`;
    if (ui.xfo) h += xfForm(x, b); }
  return h + '</div>';
}
function xcSheet() { const m = $('modal'), sh = !m.hidden && m.querySelector('.xcS'), html = xcHtml(); if (!html) { m.hidden = true; ui.xc = null; return; }
  const [x, b] = xcCur(), k = `${ui.xc.join('|')}|${b.msgs.length}|${b.due ? 1 : 0}`, nw = !sh || ui.xcK !== k; ui.xcK = k;
  m.hidden = false; if (sh) morph(m, html); else m.innerHTML = html; ui.xH = html;
  const M = m.querySelector('.xcM'); if (M && nw) requestAnimationFrame(() => { M.scrollTop = M.scrollHeight; }); }
function xkRefresh() { // otwarty czat / strona kontraktu nadążają za odpowiedziami firm
  const m = $('modal'); if (m.hidden) { ui.xc = null; ui.xp = null; return; }
  if (ui.xc && m.querySelector('.xcS')) { const html = xcHtml(); if (html !== ui.xH) xcSheet(); }
  else if (ui.xp && m.querySelector('.xkS')) { const html = xkPageHtml(); if (html !== ui.xH) { morph(m, html); ui.xH = html; } }
}
// ----- nowa oferta -----
function xkNDef(dir) {
  const mg = xkMags(), my = ktMyGoods(); let g = null, best = null;
  if (dir === 'sell') { let bq = 0; for (const z of mg) for (const k in z.st.inv) if (G[k] && z.st.inv[k] * price(k) > bq) { bq = z.st.inv[k] * price(k); g = k; best = z; } if (!g) g = [...my][0] || GK[0]; }
  else g = GK.find(k => Object.values(S.L).some(L => L.bld.some(b => B[b.t] && (B[b.t].in || {})[k]))) || GK[0];
  const z = best || mg[0], lid = z ? z.lid : S.hl, q = dir === 'sell' && z ? Math.max(qMin(g), qI(g, Math.min(z.st.inv[g] || 24 / G[g].w, 24 / G[g].w * 2))) : qI(g, Math.max(qMin(g), 24 / G[g].w));
  return { dir, g, lid, sid: z ? z.sid : null, q: String(+(+q).toFixed(3)), n: 3, ev: 2, d0: 3, pv: null, dl: dir === 'sell' ? 'dap' : 'dap', m: 'auto', sc: 'all', pl: !!(USER && DB) && dir === 'buy' };
}
function xkNO(N) { const c = curOf(N.lid); return { p: (+String(N.pv).replace(',', '.') || 0) / rate(c), q: qI(N.g, Math.max(0, +String(N.q).replace(',', '.') || 0)), n: +N.n, ev: +N.ev, d0: +N.d0, dl: N.dl, m: N.m }; }
function xkHint(N) { // co firmy dają/chcą przy tych warunkach — z kilku najlepszych
  const o = xkNO(N); if (!(o.q > 0) || !G[N.g]) return null; const cs = xkCands({ dir: N.dir, g: N.g, lid: N.lid, o, sc: N.sc }).slice(0, 6); if (!cs.length) return null;
  const v = cs.map(c => c.v).sort((a, b) => a - b); return { lo: v[0], hi: v[v.length - 1], mid: v[Math.floor(v.length / 2)], n: cs.length, far: cs.filter(c => c.ab).length };
}
function xkNewSheet() {
  const N = ui.xkN, m = $('modal'); if (!N) return; const mg = xkMags(), sell = N.dir === 'sell', c = curOf(N.lid), u = G[N.g] ? G[N.g].u : '';
  if (!mg.some(z => z.lid === N.lid && z.sid === N.sid) && mg[0]) { N.lid = mg[0].lid; N.sid = mg[0].sid; }
  const H = mg.length && G[N.g] ? xkHint(N) : null;
  if (N.pv == null && G[N.g]) { const base = H ? (sell ? H.hi * .97 : H.lo * 1.02) : sell ? lBase(S, N.lid, N.g) * 1.2 : mkBuyP(N.lid, N.g) * .95; N.pv = String(+(xkRound(base, N.lid) * rate(c)).toFixed(2)); }
  const o = xkNO(N), z = mg.find(y => y.lid === N.lid && y.sid === N.sid), have = z ? z.st.inv[N.g] || 0 : 0, gl = sell ? [...new Set([...ktMyGoods(), ...GK])].filter(k => G[k]) : GK;
  const sel = (k, a, b2, f) => `<select data-in="xkN" data-k="${k}">${Array.from({ length: b2 - a + 1 }, (_, i) => a + i).map(v => `<option value="${v}" ${v === +N[k] ? 'selected' : ''}>${f ? f(v) : v}</option>`).join('')}</select>`;
  const blk = N.pl && !sell ? Math.round(o.p * o.q * o.n * 100) / 100 : 0;
  const was = !m.hidden && m.querySelector('.xkN'); m.hidden = false;
  const html = `<div class="sheet bzDet xkN"><div class="row"><b class="grow" style="font-size:19px">${sell ? '📤 Sprzedam' : '📥 Kupię'}</b><button class="btn s" data-a="close">Zamknij</button></div>
    <div class="mut small" style="margin:2px 0 8px">${sell ? 'Firmy z całego świata zobaczą ofertę i odezwą się na czacie — każda może negocjować cenę, ilość, terminy i sposób dostawy. Eksport na inne kontynenty jedzie statkiem, pociągiem albo samolotem przewoźnika.' : 'Firmy (też z innych kontynentów) zaproponują dostawy — negocjujecie cenę, ilość, terminy i sposób dostawy na czacie.'}</div>
    ${!mg.length ? '<div class="warn">Potrzebujesz magazynu — postaw go na działce (Produkcja › Buduj i działki).</div></div>' : `
    <label class="f">Towar</label><select data-in="xkN" data-k="g">${DEP.map(dp => { const gs = gl.filter(k => GDEP(k) === dp.id); return gs.length ? `<optgroup label="${dp.n}">${gs.map(k => `<option value="${k}" ${k === N.g ? 'selected' : ''}>${G[k].n}</option>`).join('')}</optgroup>` : ''; }).join('')}</select>
    <label class="f">${sell ? 'Z magazynu' : 'Do magazynu'}</label><select data-in="xkN" data-k="st">${mg.map(y => `<option value="${y.lid}|${y.sid}" ${y.lid === N.lid && y.sid === N.sid ? 'selected' : ''}>${esc(LOC[y.lid].n)} — ${esc(y.st.n)}${sell ? ` · ${uq(y.st.inv[N.g] || 0, N.g)}` : ` · wolne ${qty(stFreeOf(y.st))} t`}</option>`).join('')}</select>
    <div class="grid2"><div><label class="f">Partia (${u})</label><input type="number" inputmode="decimal" min="0" step="any" data-in="xkN" data-k="q" value="${esc(N.q)}"></div><div><label class="f">Ile partii</label>${sel('n', 1, 12)}</div>
      <div><label class="f">Co ile dni</label>${sel('ev', 1, 14)}</div><div><label class="f">Pierwsza za (dni)</label>${sel('d0', 1, 21)}</div></div>
    ${sell && have < o.q ? `<div class="mut small" style="margin-top:4px">W tym magazynie jest ${uq(have, N.g)} — resztę musisz wyprodukować albo dowieźć przed wysyłką.</div>` : ''}
    <label class="f">Dostawa</label><div class="xfDl">${['exw', 'term', 'dap'].map(k => `<button class="${N.dl === k ? 'on' : ''}" data-a="xkDl" data-v="${k}"><i>${XDL[N.dir][k][0]}</i><b>${XDL[N.dir][k][1]}</b></button>`).join('')}</div>
    <div class="mut small" style="margin:4px 2px 0">${XDL[N.dir][N.dl][2]}</div>
    <div class="grid2"><div><label class="f">Transport</label><select data-in="xkN" data-k="m">${XM.map(([k, n]) => `<option value="${k}" ${N.m === k ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
      <div><label class="f">Gdzie szukać firm</label><select data-in="xkN" data-k="sc">${[['all', '🌍 Cały świat'], ['abroad', '✈️ Inne kontynenty'], ['land', '🏠 Mój kontynent']].map(([k, n]) => `<option value="${k}" ${N.sc === k ? 'selected' : ''}>${n}</option>`).join('')}</select></div></div>
    <label class="f">Cena za ${u} (${c})</label><input type="number" inputmode="decimal" min="0" step="any" data-in="xkN" data-k="pv" value="${esc(N.pv)}">
    <div class="xkH">${H ? `${sell ? 'Firmy płacą' : 'Firmy sprzedają'} przy tej dostawie ok. <b>${mL(H.lo, N.lid)}–${mL(H.hi, N.lid)}</b>/${u} (${H.n} najlepszych${H.far ? `, ${H.far} z innych kontynentów` : ''}). ${sell ? 'Wyżej = mniej chętnych i twardsze negocjacje.' : 'Niżej = mniej chętnych.'}` : 'Nie widzę firm dla takich warunków — zmień dostawę, transport albo zasięg.'}
      <div class="mut small">Rynek u Ciebie: ${sell ? `sprzedaż ok. ${mL(mkSellP(N.lid, N.g), N.lid)}` : `zakup ok. ${mL(mkBuyP(N.lid, N.g), N.lid)}`}/${u}</div></div>
    ${!sell && USER && DB ? `<label class="xkPl"><input type="checkbox" data-in="xkN" data-k="pl" ${N.pl ? 'checked' : ''}><span><b>👤 Pokaż też graczom</b> na kontrakty.xyx — zablokujesz ${mL(blk || o.p * o.q * o.n, N.lid)}; jak dogadasz się z firmą, pieniądze wrócą.</span></label>` : ''}
    <div class="bzInfoBox" id="xkSum">${xkNSum()}</div>
    <div class="btns"><button class="btn p" style="flex:1;min-height:50px" data-a="xkPost" ${o.p > 0 && o.q >= qMin(N.g) ? '' : 'disabled'}>Opublikuj — firmy odpowiedzą w kilka minut</button></div></div>`}`;
  if (was) morph(m, html); else m.innerHTML = html;
}
function xkNSum() { const N = ui.xkN; if (!N || !G[N.g]) return ''; const o = xkNO(N); return `Cały kontrakt: <b>${uq(o.q * o.n, N.g)}</b> za <b>${mL(o.p * o.q * o.n, N.lid)}</b> · ${o.n > 1 ? `${o.n} partii co ${xDn(o.ev)}, ` : ''}pierwsza za ${xDn(o.d0)}.`; }
function xkPost() {
  const N = ui.xkN; if (!N || !G[N.g] || !LOC[N.lid]) return; const o = xkNO(N);
  if (!(o.p > 0) || !(o.q >= qMin(N.g))) { toast('Uzupełnij ilość i cenę'); return; }
  const x = { id: 'xk' + S.nid++, dir: N.dir, g: N.g, lid: N.lid, sid: N.sid, o, sc: N.sc, st: 'open', t: S.clock, bids: [], ci: 0, nx: S.clock + xr(8, 20) * 1000 };
  ui.xkCC = {}; const cs = xkCands(x); if (!cs.length) { toast('Żadna firma nie przyjmie takich warunków — zmień dostawę, transport albo zasięg'); return; }
  const top = cs.slice(0, 4), rest = cs.slice(4).sort(() => Math.random() - .5); x.cand = [...top.sort(() => Math.random() - .5), ...rest].slice(0, 8);
  (S.xk = S.xk || []).push(x);
  if (N.pl && N.dir === 'buy' && USER && DB) xkKtPost(x);
  addNews(S, `🤝 Oferta: ${N.dir === 'sell' ? 'sprzedam' : 'kupię'} ${uq(o.q, N.g)} ${G[N.g].n} × ${o.n} po ${mL(o.p, N.lid)} — czekam na firmy`);
  ui.xkN = null; save(); xkPage(x.id); render(true); toast('Oferta opublikowana — firmy odezwą się na czacie');
}
function xkKtPost(x) { // zakup: ta sama oferta dla graczy na kontrakty.xyx (dziennie, jak kontrakty graczy)
  const st = stById(S.L[x.lid], x.sid), o = x.o, days = Math.min(14, Math.max(1, (o.n - 1) * o.ev + 1)), per = o.q * o.n / days, tot = Math.round(per * days * o.p * 100) / 100, c = curOf(x.lid);
  if (!st || !canL(x.lid, tot)) { toast(`Za mało ${c}, żeby pokazać ofertę graczom — idzie tylko do firm`); return; }
  payC(S, c, tot); save(); const pos = stPos(x.lid, st);
  DB.collection('kontrakty').add({ uid: USER.uid, from: clean(S.name), col: S.color, lid: x.lid, sid: x.sid, la: pos[0], lo: pos[1], dn: `${st.n} (${LOC[x.lid].n})`, g: x.g, per, days, price: o.p, tot, paid: 0, done: {}, st: 'open', ts: Date.now(), tg: S.clock })
    .then(r => { const y = (S.xk || []).find(z => z.id === x.id); if (y && y.st === 'open') y.doc = r.id; else ktSettle(r.id); save(); })
    .catch(() => { earnC(S, c, tot); save(); toast('Nie udało się pokazać oferty graczom'); });
}

function xcCur() { const [xid, bid] = ui.xc || [], x = (S.xk || []).find(y => y.id === xid), b = x && x.bids.find(y => y.id === bid); return [x, b]; }
function xkChoose() { const m = $('modal'); m.hidden = false;
  m.innerHTML = `<div class="sheet bzDet"><div class="row"><b class="grow" style="font-size:19px">Dodaj kontrakt</b><button class="btn s" data-a="close">Zamknij</button></div>
    <button class="xkCh" data-a="xkNew" data-v="sell"><i>📤</i><span><b>Sprzedam</b><small>firmy z całego świata kupią Twój towar — też eksport na inne kontynenty; negocjacje na czacie</small></span></button>
    <button class="xkCh" data-a="xkNew" data-v="buy"><i>📥</i><span><b>Kupię</b><small>firmy zaproponują dostawy${USER && DB ? ', a gracze zobaczą zlecenie na kontrakty.xyx' : ''}; negocjacje na czacie</small></span></button>
    ${USER && DB ? '<button class="xkCh" data-a="ktNewP"><i>👤</i><span><b>Tylko dla graczy</b><small>zapotrzebowanie dziennie, jak dotąd</small></span></button>' : ''}</div>`; }

// ----- opłacalność: koszt i zysk na 1 sztukę wyrobu -----
const PX_OLD = 3 * 864e5;
function pxGet(g) { const o = S.px && S.px[g]; if (!o) return { b: null, s: null, t: 0, bq: 0, sq: 0 };
  return { b: o.bq > 1e-9 && S.clock - (o.bT || 0) < PX_OLD ? o.bv / o.bq : null, s: o.sq > 1e-9 && S.clock - (o.sT || 0) < PX_OLD ? o.sv / o.sq : null, t: o.tq > 1e-9 ? o.tv / o.tq : 0, bq: o.bq || 0, sq: o.sq || 0 }; }
function mkBuyP(lid, g) { let p = Infinity; for (const f of firmsOf(lid)) if (f.k !== 'hurtw' && f.gs.includes(g)) p = Math.min(p, fPrice(S, f, g) * 1.15); return isFinite(p) ? p : lBase(S, lid, g) * 1.15; } // rynek: kupno w tej miejscowości
function mkSellP(lid, g) { const p = lPrice(S, lid, g); return (p > 0 ? p : lBase(S, lid, g)) * (1 + .04 * S.perk.sell) * (1 - taxOf(lid)); } // rynek: sprzedaż netto (po podatku)
const ownMade = g => { let q = 0; for (const lid in S.L) for (const b of S.L[lid].bld) if (b.ek && b.ek.o[g]) q += b.ek.o[g]; return q; };
function ovHour(lid, b) { // koszty zakładu na godzinę teraz (gdy nie ma jeszcze historii)
  const L = S.L[lid], p = b.p != null && plots(L).find(x => x.id === b.p), upkM = Math.max(.3, 1 - .07 * S.perk.upk), n = p ? L.bld.filter(x => x.p === p.id && B[x.t]).length || 1 : 1;
  return wkHourCost(b) + agHourCost(b, b.waU || 0) + cumCost(b.t, b.l) * .0002 * upkM / 24 + (p ? (plotCost(lid, p.sz) * PLOT_UPK * p.lv + (p.mg ? MAGC[p.sz] * MAG_UPK * p.mg : 0)) * upkM / n : 0); }
function ownCost(g, depth) { // koszt własny towaru z Twoich zakładów (średnia ważona produkcją)
  if (depth > 3) return null; let c = 0, q = 0;
  for (const lid in S.L) for (const b of S.L[lid].bld) { const m = b.ek && b.ek.o[g]; if (!(m > 1e-9)) continue; const u = unitEcon(lid, b, depth), r = u && u.find(x => x.g === g); if (r) { c += r.cost * m; q += m; } }
  return q > 0 ? c / q : null; }
function inPrice(lid, g, depth) { // cena wsadu: kupowany (średnia + transport), własny (koszt własny + transport) albo rynek
  const x = pxGet(g), own = ownMade(g);
  if (own > x.bq || x.b == null) { const c = own > 0 ? ownCost(g, depth + 1) : null; if (c != null) return { p: c + x.t, src: 'own', tr: x.t, b: c }; }
  if (x.b != null) return { p: x.b + x.t, src: 'buy', tr: x.t, b: x.b };
  return { p: mkBuyP(lid, g), src: 'mk', tr: 0, b: mkBuyP(lid, g) };
}
function unitEcon(lid, b, depth = 0) { // na 1 jednostkę każdego wyrobu: wsady, koszty zakładu, sprzedaż, zysk (faktycznie i po cenach rynkowych)
  const d = B[b.t]; if (!d || !d.out) return null; const e = b.ek, outs = Object.keys(d.out).map(g => ({ g, q: d.out[g] * locF(S, lid, d, g) }));
  const vm = outs.map(o => o.q * Math.max(1e-9, mkSellP(lid, o.g))), vt = vm.reduce((a, v) => a + v, 0) || 1;
  return outs.map(({ g, q }, i) => { const sh = vm[i] / vt, made = (e && e.o[g]) || 0;
    const rows = Object.keys(d.in || {}).map(gi => { const per = d.in[gi] * sh / q, a = inPrice(lid, gi, depth), pm = mkBuyP(lid, gi); return { g: gi, per, pa: a.p, src: a.src, tr: a.tr, b: a.b, pm, ca: per * a.p, cm: per * pm }; });
    let ov, ovS; if (made > 1e-6 && e.h > .5) { ov = e.c * sh / made; ovS = 'fakt'; }
    else { const rate = capQ(b.t, b.l) * (1 + .08 * S.perk.prod) * (b.pw || 1) * Math.max(.05, staffF(b)) * q; ov = rate > 0 ? ovHour(lid, b) * sh / rate : 0; ovS = 'szac'; }
    const sp = pxGet(g), saleM = mkSellP(lid, g), sale = sp.s != null ? sp.s - sp.t : saleM, inA = rows.reduce((a, r) => a + r.ca, 0), inM = rows.reduce((a, r) => a + r.cm, 0);
    const rate = made > 1e-6 && e.h > .5 ? made / e.h : 0;
    return { g, rows, ov, ovS, cost: inA + ov, costM: inM + ov, sale, saleSrc: sp.s != null ? 'sprz' : 'mk', saleTr: sp.s != null ? sp.t : 0, saleM, prof: sale - inA - ov, profM: saleM - inM - ov, rate }; });
}
const usedBy = g => { const n = new Set(); for (const lid in S.L) for (const b of S.L[lid].bld) { const d = B[b.t]; if (d && d.in && d.in[g]) n.add(d.n); } return [...n]; };
const pctTxt = (a, b) => b > 1e-9 ? `${a >= 0 ? '+' : ''}${Math.round(a / b * 100)}%` : '';
const sgn = (v, f) => `<b class="${v >= 0 ? 'pos' : 'neg'}">${v >= 0 ? '+' : '−'}${f(Math.abs(v))}</b>`;
function zLine(lid, b) { // jedna linijka w karcie zakładu
  const u = unitEcon(lid, b); if (!u || !u.length) return ''; const m = u.reduce((a, x) => (x.sale * (x.rate || 1) > a.sale * (a.rate || 1) ? x : a), u[0]), ph = u.reduce((a, x) => a + x.prof * x.rate, 0);
  return `<button class="zLine" data-a="zysk" data-l="${lid}" data-id="${b.id}"><span>💰 Na 1 ${esc(G[m.g].u)} ${G[m.g].n.toLowerCase()}: ${sgn(m.prof, v => mL(v, lid))} <span class="mut">(${pctTxt(m.prof, m.sale)})</span></span><span class="mut">${ph ? `${ph >= 0 ? '+' : '−'}${mL(Math.abs(ph), lid)}/h` : ''} ›</span></button>`; }
function zyskHtml(lid, b) { // rozpiska na 1 sztukę
  const u = unitEcon(lid, b), d = B[b.t]; if (!u) return '';
  const SRC = { buy: 'kupujesz', own: 'z Twojej produkcji', mk: 'nie kupujesz — cena rynkowa' }, M = v => mL(v, lid);
  return u.map(x => { const nm = `${G[x.g].n.toLowerCase()}`, un = esc(G[x.g].u), sh = x.sale > 1e-9;
    return `<div class="zT"><div class="zH">Na 1 ${un} ${nm}<span>Twoje</span><span>Rynek</span></div>
      ${x.rows.map(r => `<div class="zR"><div class="grow"><b>${G[r.g].n}</b> <span class="mut">${uq(r.per, r.g)}</span><small>${SRC[r.src]}${r.src !== 'mk' ? ` · ${M(r.b)}/${esc(G[r.g].u)}${r.tr > 1e-9 ? ` + transport ${M(r.tr)}` : ''}` : ''}</small></div><span>${M(r.ca)}</span><span class="mut">${M(r.cm)}</span></div>`).join('')}
      <div class="zR"><div class="grow"><b>Zakład</b><small>płace, agencja, utrzymanie, działka${x.ovS === 'szac' ? ' — szacunek z obecnej obsady' : ' — średnio z ostatnich dni'}</small></div><span>${M(x.ov)}</span><span class="mut">${M(x.ov)}</span></div>
      <div class="zR zS"><div class="grow"><b>Koszt razem</b></div><span>${M(x.cost)}</span><span class="mut">${M(x.costM)}</span></div>
      <div class="zR"><div class="grow"><b>Sprzedaż</b><small>${x.saleSrc === 'sprz' ? `średnio ze sprzedaży${x.saleTr > 1e-9 ? `, po odjęciu transportu ${M(x.saleTr)}` : ''}` : `jeszcze nie sprzedajesz — cena rynkowa${usedBy(x.g).length ? ` (używasz w: ${usedBy(x.g).join(', ')})` : ''}`}, po podatku</small></div><span>${M(x.sale)}</span><span class="mut">${M(x.saleM)}</span></div>
      <div class="zR zP"><div class="grow"><b>Zysk na 1 ${un}</b></div><span>${sgn(x.prof, M)}<small>${pctTxt(x.prof, x.sale)}</small></span><span>${sgn(x.profM, M)}<small>${pctTxt(x.profM, x.saleM)}</small></span></div>
      ${x.rate > 1e-9 ? `<div class="zF">Produkujesz ok. ${uq(x.rate, x.g)}/h → ${sgn(x.prof * x.rate, M)}/h, ${sgn(x.prof * x.rate * 24, M)}/dobę</div>` : '<div class="zF mut">Zakład jeszcze nie produkował — koszt zakładu szacowany.</div>'}</div>`; }).join('')
    + `<div class="mut small" style="margin-top:8px">„Twoje” — średnie z Twoich zakupów i sprzedaży (świeższe ważą więcej), z transportem i płacami kierowców. „Rynek” — ceny teraz w ${esc(LOC[lid].n)}.</div>`; }
function zyskSheet(lid, id) { const b = S.L[lid] && S.L[lid].bld.find(x => x.id == id); if (!b) return; $('modal').hidden = false;
  $('modal').innerHTML = `<div class="sheet"><div class="row"><b class="grow" style="font-size:17px">💰 ${B[b.t].n} · ${esc(LOC[lid].n)}</b><button class="btn s" data-a="close">Zamknij</button></div>
    <div class="mut small" style="margin:4px 0 10px">Ile kosztuje i ile zarabiasz na 1 sztuce wyrobu</div>${zyskHtml(lid, b)}</div>`; }
function vZysk() { // wszystkie zakłady i towary
  const rows = []; for (const lid in S.L) for (const b of S.L[lid].bld) { const u = unitEcon(lid, b); if (u) for (const x of u) rows.push({ lid, b, x }); }
  rows.sort((a, c) => c.x.prof * c.x.rate - a.x.prof * a.x.rate || c.x.prof - a.x.prof); const H = v => mH(v), tot = rows.reduce((a, r) => a + r.x.prof * r.x.rate, 0);
  let h = `${UI2 ? hSeg2() : ''}<h2>💰 Zyski na towarach</h2><div class="card"><div class="row"><span class="grow">Zakłady razem (przy obecnej produkcji)</span>${sgn(tot, H)}<span class="mut">/h</span></div>
    <div class="mut small">Koszt = surowce (z transportem) + płace, agencja, utrzymanie zakładu i działki. Dotknij zakładu — rozpiska na 1 sztukę.</div></div>`;
  h += rows.length ? `<div class="card zList"><div class="zH">Zakład · wyrób<span>Koszt / cena</span><span>Zysk</span></div>${rows.map(({ lid, b, x }) => `<button class="zR" data-a="zysk" data-l="${lid}" data-id="${b.id}"><div class="grow"><b>${B[b.t].n}</b> <span class="mut">${esc(LOC[lid].n)}</span><small>na 1 ${esc(G[x.g].u)} ${G[x.g].n.toLowerCase()}${x.rate > 1e-9 ? ` · ${uq(x.rate, x.g)}/h` : ''}</small></div>
      <span>${H(x.cost)}<small>${H(x.sale)}</small></span><span>${sgn(x.prof, H)}<small>${x.rate > 1e-9 ? `${x.prof * x.rate >= 0 ? '+' : '−'}${H(Math.abs(x.prof * x.rate))}/h` : pctTxt(x.prof, x.sale)}</small></span></button>`).join('')}</div>` : '<div class="card mut">Nie masz jeszcze zakładów.</div>';
  const gs = Object.keys(S.px || {}).filter(g => G[g]).map(g => ({ g, ...pxGet(g) })).filter(x => x.b != null || x.s != null || x.t > 0).sort((a, c) => G[a.g].n.localeCompare(G[c.g].n, 'pl'));
  h += `<h2>Ceny Twoich towarów</h2>${gs.length ? `<div class="card zList"><div class="zH">Towar<span>Kupujesz</span><span>Sprzedajesz</span></div>${gs.map(x => `<div class="zR"><div class="grow"><b>${G[x.g].n}</b> <span class="mut">za 1 ${esc(G[x.g].u)}</span>${x.t > 1e-9 ? `<small>transport ${H(x.t)}/${esc(G[x.g].u)}</small>` : ''}</div>
      <span>${x.b != null ? H(x.b) : '—'}<small>rynek ${H(mkBuyP(S.hl, x.g))}</small></span><span>${x.s != null ? H(x.s) : '—'}<small>rynek ${H(mkSellP(S.hl, x.g))}</small></span></div>`).join('')}
    <div class="mut small" style="margin-top:6px">Średnie z ostatnich dni (świeższe ważą więcej); rynek — ${esc(LOC[S.hl].n)} teraz.</div></div>` : '<div class="card mut">Kup albo sprzedaj coś — tu pojawią się Twoje średnie ceny.</div>'}`;
  return h; }
function needH(lid, g) { // ile towaru g na godzinę biorą zakłady w miejscowości
  const L = S.L[lid]; if (!L) return 0; const pm = 1 + .08 * S.perk.prod; let n = 0;
  for (const b of L.bld) { const d = B[b.t]; if (!d || !d.in || !d.in[g] || b.off) continue; let fa = 1;
    if (b.auto !== false && d.out) { const st = stById(L, 'b' + b.id), full = 4 * capQ(b.t, b.l) * pm * Object.entries(d.out).reduce((a, [x, v]) => a + v * G[x].w, 0); // pod zbyt: wyroby nie schodzą — zakład zwalnia i bierze mniej
      if (st && full > 0) fa = Math.max(.25, clamp((1 - Object.keys(d.out).reduce((a, x) => a + (st.inv[x] || 0) * G[x].w, 0) / full) / .5, 0, 1)); }
    n += d.in[g] * capQ(b.t, b.l) * pm * (b.pw || 1) * Math.max(.3, staffF(b)) * fa; }
  return n; }
const tHM = t => { const d = new Date(t), n = new Date(S.clock), hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
  dd = Math.round((new Date(n.getFullYear(), n.getMonth(), n.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
  return dd <= 0 ? hm : dd === 1 ? `wczoraj ${hm}` : `${d.getDate()}.${String(d.getMonth() + 1).padStart(2, '0')} ${hm}`; };
function mlogHtml(o, max = 5) { // ostatni ruch towaru w składzie
  const a = [...((o && o.ml) || []).slice(-2), ...((o && o.mi) || []).slice(-(max - 1))].filter(e => G[e.g]).sort((x, y) => y.t - x.t).slice(0, max); if (!a.length) return '';
  return `<div class="mlog"><div class="mut small">Ostatni ruch towaru</div>${a.map(e => `<div class="mlr ${e.k}"><b>${e.k === 'in' ? '+' : '−'}${uq(e.q, e.g)}</b> ${G[e.g].n}
    <span class="mut">· ${esc(e.k === 'use' ? `zabrała do produkcji: ${e.n}` : e.n)} · ${tHM(e.t0)}${e.t - e.t0 > 3e5 ? '–' + tHM(e.t).replace(/^wczoraj /, '') : ''}</span></div>`).join('')}</div>`; }
function incHtml(lid) { // co jedzie do składów w tej miejscowości
  const L = S.L[lid], vs = [...S.veh, ...S.ships].filter(v => v.st !== 'idle' && v.job === 'unload' && v.to === lid && v.q > 0 && G[v.g]), tr = (L && L.tr) || [];
  if (!vs.length && !tr.length) return '';
  return `<div class="card inc"><b>🚚 W drodze do: ${esc(LOC[lid].n)}</b>${vs.map(v => `<div class="row small"><span class="grow">${esc(uName(v, !v.k))} — <b>${uq(v.q, v.g)} ${G[v.g].n}</b> → ${esc(stripN(v.dr || {}) || 'skład')}</span><span class="mut">za ${durTxt(Math.max(0, (v.tA || v.t1) - S.clock))}</span></div>`).join('')}
    ${tr.map(x => { const b = L.bld.find(y => y.id === x.b); return `<div class="row small"><span class="grow">↪ ${uq(x.q, x.g)} ${G[x.g].n}: ${esc(x.fn)} → ${esc(b ? B[b.t].n : 'skład')} <span class="mut">(wewnątrz miejscowości)</span></span><span class="mut">za ${durTxt(Math.max(0, x.t - S.clock))}</span></div>`; }).join('')}</div>`; }
// ----- nowy interfejs: Handel › Rynek — Moje towary | Ceny i firmy | Kontrakty | Kantor -----
const mSeg = M => `<div class="seg4 mSeg">${[['tow', '📦 Towary'], ['ceny', '💲 Ceny'], ['kt', `📄 Kontrakty${S && xkUn() ? ` <i class="xkDot">${xkUn()}</i>` : ''}`], ['kantor', '💱 Kantor']].map(([v, n]) => `<button class="${M === v ? 'on' : ''}" data-a="msub" data-v="${v}">${n}</button>`).join('')}</div>`;
function mTow(lid, list) { // towary w miejscowości zbiorczo, z wartością i sprzedażą; składy zwinięte
  const L = S.L[lid], ss = stores(L), agg = {};
  for (const st of ss) for (const [g, q] of Object.entries(st.inv)) { if (!(q > 1e-3) || !G[g]) continue; const a = agg[g] || (agg[g] = { q: 0, m: 0, b: 0, src: null, sq: 0 }); a.q += q; if (st.k === 'b') a.b += q; else a.m += q;
    if (q > a.sq && (st.k !== 'b' || !(B[st.o.t] && B[st.o.t].in && B[st.o.t].in[g]))) { a.sq = q; a.src = st.id; } }
  const rows = Object.entries(agg).map(([g, a]) => ({ g, ...a, v: a.q * mkSellP(lid, g), nh: needH(lid, g) })).sort((x, y) => y.v - x.v), tv = rows.reduce((x, r) => x + r.v, 0);
  let h = locChips(list, lid, 'ml') + `<div class="vSum"><div><b>${mL(tv, lid)}</b><span>wartość towarów</span></div><div><b>${qty(stUsed(S, lid))} / ${qty(stCap(S, lid))} t</b><span>zajęte miejsce</span></div><div><b>${rows.length}</b><span>${pl(rows.length, 'towar', 'towary', 'towarów')}</span></div></div>`;
  h += incHtml(lid);
  h += rows.length ? `<div class="vSecH">Twoje towary w ${esc(LOC[lid].n)}<span>${rows.length}</span></div>` + rows.map(r => { const bn = bestNear(lid, r.g), used = r.nh > 1e-9;
    return `<div class="mRow"><div class="grow"><div class="vN"><b>${G[r.g].n}</b><em>${uq(r.q, r.g)} · ${mL(r.v, lid)}</em></div>
      <small>${r.b > 1e-3 && r.m > 1e-3 ? `magazyn ${uq(r.m, r.g)} · w zakładach ${uq(r.b, r.g)}` : r.b > 1e-3 ? 'w składach zakładów' : 'w magazynie'}${used ? ` · zakłady biorą ~${uq(r.nh, r.g)}/h (na ${durTxt(r.q / r.nh * 36e5)})` : ''}</small>
      ${bn && !used ? `<small>Najlepiej: ${esc(bn.f.n)}, ${esc(LOC[bn.id].n)} — ${mL(bn.p, bn.id)}/${G[r.g].u}</small>` : ''}</div>
      ${r.src && !used ? `<button class="btn s g" data-a="goSell" data-l="${lid}" data-src="${r.src}" data-g="${r.g}">Sprzedaj</button>` : used ? '<span class="mut small">surowiec</span>' : ''}</div>`; }).join('')
    : '<div class="card mut">Pusto — w tej miejscowości nie masz teraz towaru.</div>';
  h += `<div class="vSecH">Składy i magazyny<span>${ss.length}</span></div>` + ss.map(st => { const used = invW(st.inv), gs = Object.entries(st.inv).filter(([g, q]) => q > 1e-3 && G[g]);
    return `<details class="mSt" data-k="ms${st.id}" ${dOpen('ms' + st.id, false) ? 'open' : ''}><summary><span class="vI">${st.k === 'm' ? '📦' : st.k === 'y' ? '🧱' : '🏭'}</span><span class="grow"><b>${esc(st.n)}</b>
      <small>${st.k !== 'y' ? `${qty(used)} / ${qty(st.cap)} t` : 'plac'}${gs.length ? ` · ${gs.slice(0, 3).map(([g]) => G[g].n.toLowerCase()).join(', ')}${gs.length > 3 ? '…' : ''}` : ' · pusto'}</small>
      ${st.k !== 'y' ? `<span class="vB ${used > st.cap * .9 ? 'r' : ''}"><i style="width:${Math.min(100, used / st.cap * 100)}%"></i></span>` : ''}</span></summary>
      <div>${gs.map(([g, q]) => `<div class="row small" style="padding:5px 0;border-top:1px solid var(--line)"><span class="grow">${G[g].n}</span><b>${uq(q, g)}</b></div>`).join('') || '<div class="mut small">Pusto.</div>'}${st.o ? mlogHtml(st.o) : ''}</div></details>`; }).join('');
  return h; }
function vMagazyn() {
  const list = LOCS.filter(l => S.L[l.id]);
  if (!S.L[ui.ml]) ui.ml = S.L[S.hl] ? S.hl : list[0].id;
  const lid = ui.ml, L = S.L[lid], l = LOC[lid], ss = stores(L), V2 = v2(), MS = V2 ? (ui.msub || 'tow') : '';
  if (V2 && MS === 'tow') return mSeg(MS) + mTow(lid, list);
  if (V2 && MS === 'kt') return mSeg(MS) + kontrakty();
  if (V2 && MS === 'kantor') return mSeg(MS) + kantor();
  let h = V2 ? mSeg(MS) + crCard() : crCard() + (UI2 ? '' : `<button class="zGo" data-tab="zysk">💰 <b>Zyski na towarach</b><span class="mut small">koszt i zysk na 1 sztuce każdego wyrobu ›</span></button>`) + kantor() + `<h2>Składy i magazyny</h2>` + locChips(list, lid, 'ml');
  if (!V2) {
  h += `<div class="card"><div class="row"><b class="grow">${flag(l.cc)} ${l.n}</b><span class="mut small">${qty(stUsed(S, lid))} / ${qty(stCap(S, lid))} t</span></div>
    <div class="mut small">Każdy zakład ma własny skład (~4 h produkcji), nadmiar idzie do magazynu. Zakłady w tej miejscowości same biorą surowce z magazynów — przywieziony towar szybko przechodzi do zakładu. Towar sprzedajesz, wysyłając pojazd do firmy.</div></div>` + incHtml(lid);
  for (const st of ss) {
    const used = invW(st.inv), gs = Object.entries(st.inv).filter(([, q]) => q > 1e-3);
    h += `<div class="card"><div class="row"><b class="grow">${st.k === 'm' ? '📦 ' : st.k === 'y' ? '🧱 ' : '🏭 '}${esc(st.n)}</b>${st.k !== 'y' ? `<span class="mut small">${qty(used)} / ${qty(st.cap)} t</span>` : ''}</div>
      ${st.k !== 'y' ? `<div class="bar ${used > st.cap * .9 ? 'r' : ''}"><i style="width:${Math.min(100, used / st.cap * 100)}%"></i></div>` : ''}
      ${st.k === 'b' && st.o.off ? '<div class="warn">Produkcja zatrzymana</div>' : ''}
      ${gs.length ? gs.map(([g, q]) => { const bn = bestNear(lid, g);
        const nh = st.k !== 'b' ? needH(lid, g) : 0;
        return `<div class="row" style="padding:7px 0;border-top:1px solid var(--line)"><div class="grow"><b>${G[g].n}</b> <span class="mut">· ${uq(q, g)}</span>${nh > 1e-9 ? ` <span class="mut small">· zakłady biorą ~${uq(nh, g)}/h (starczy na ${durTxt(q / nh * 36e5)})</span>` : ''}
          ${bn ? `<div class="mut small">Najlepiej: ${esc(bn.f.n)}, ${esc(LOC[bn.id].n)} — ${mL(bn.p, bn.id)}/${G[g].u}</div>` : ''}</div>
          <button class="btn s g" data-a="goSell" data-l="${lid}" data-src="${st.id}" data-g="${g}">Wyślij</button></div>`; }).join('') : '<div class="mut small" style="margin-top:6px">Pusto.</div>'}${st.o ? mlogHtml(st.o) : ''}</div>`;
  }
  h += kontrakty(); }
  // rynek w wybranej miejscowości: firmy i ceny
  if (!LOC[ui.pl]) ui.pl = lid;
  const pl = ui.pl, pL = LOC[pl], pd = ui.pdep || 'all', pg = GK.filter(g => pd === 'all' || GDEP(g) === pd), fs = firmsAll(pl);
  h += `<div class="deph"><h2 class="grow">Rynek: ${flag(pL.cc)} ${esc(pL.n)} <span class="mut small">· ${fmt(popOf(pl))} mieszk. · ${fs.length} firm · podatek ${Math.round(taxOf(pl) * 100)}%</span></h2><div class="depbtns"><button class="btn s b" data-a="priceMap">🗺 Mapa cen</button></div></div>
    <input class="fsq" placeholder="Wpisz dowolną miejscowość…" data-pq="1" value="${esc(ui.pq || '')}"><div class="chips2" id="pqRes">${pqRes()}</div>
    <select data-in="pdep" style="margin:6px 0 8px"><option value="all">Wszystkie działy</option>${DEP.map(x => `<option value="${x.id}" ${x.id === pd ? 'selected' : ''}>${x.i} ${x.n}</option>`).join('')}</select>
    <div class="card"><table><thead><tr><th>Towar</th><th class="n">Najlepsza cena</th><th class="n">Firm</th><th></th></tr></thead><tbody>
    ${pg.map(g => { const n = buyers(pl, g).length, f = bestFirm(S, pl, g);
      return `<tr><td>${G[g].n}</td><td class="n">${f ? `${mL(fPrice(S, f, g), pl)}<small class="mut">/${G[g].u}</small>` : '<span class="mut">—</span>'}</td><td class="n">${n || '<span class="mut">0</span>'}</td><td>${spark([...S.m[g].h, price(g)])}</td></tr>`; }).join('')}
    </tbody></table><div class="mut small" style="margin-top:6px">„—” = nikt tu tego nie kupuje. Więcej mieszkańców = więcej firm i większy popyt.</div></div>
    <h2>Firmy w ${esc(pL.n)} (${fs.length})</h2>`;
  for (const f of fs) {
    if (f.k === 'hurtw') { h += `<div class="card firm"><b>${esc(f.n)}</b><div class="mut small" style="margin-top:3px">Kupuje każdy towar za ok. 70% ceny — dużo naraz, cena spada wolno. Dobre, gdy nikt inny tego nie kupuje.</div></div>`; continue; }
    const gs = f.gs.filter(g => pd === 'all' || GDEP(g) === pd); if (!gs.length) continue;
    h += `<div class="card firm"><div class="row"><b class="grow">${f.player ? '👤 ' : ''}${esc(f.n)}</b>${f.player ? `<span class="mut small">chce ${uq(f.left, f.gs[0])}</span>` : ''}</div>
      <div class="fgs">${gs.map(g => { const sat = f.player ? 0 : clamp(fsat(S, f, g) / fDepth(f, g), 0, 1.5), c = ctFor(f.id, g);
        return `<span class="fg">${c ? '📄 ' : ''}${G[g].n} <b>${mL(c ? c.price : fPrice(S, f, g), pl)}</b>${f.player ? '' : `<i class="satb"><i style="width:${Math.min(100, sat * 70)}%"></i></i>`}</span>`; }).join('')}</div></div>`;
  }
  return h;
}

// formularz kursu: skąd (skład) → dokąd (firma albo swój skład); albo jazda po zakup
const goodsOpts = (sel, only) => DEP.map(x => { const gs = (only || GK).filter(g => GDEP(g) === x.id); return gs.length ? `<optgroup label="${x.n}">${gs.map(g => `<option value="${g}" ${g === sel ? 'selected' : ''}>${G[g].n}</option>`).join('')}</optgroup>` : ''; }).join('');
function findLocs(q, filt, n = 8) {
  q = (q || '').trim().toLowerCase(); if (q.length < 2) return [];
  const a = [], b = [];
  for (const l of LOCS) { if (!filt(l)) continue; const nn = l.n.toLowerCase(); if (nn.startsWith(q)) a.push(l); else if (nn.includes(q)) b.push(l); if (a.length >= n) break; }
  return [...a, ...b].slice(0, n);
}
// ===== FORMULARZ KURSU: towar → skąd → dokąd =====
const okLoc = (u, ship) => { const at = LOC[u.at]; return l => !!l && (ship ? !!l.port : l.ld === at.ld); };
const sameSp = (a, b) => a && b && a.k === b.k && a.id === b.id && a.lid === b.lid;
function townsNear(lid, ship, n) { return [...new Set([lid, ...(ship ? portDests(lid) : vehDests(lid))])].slice(0, n); }
function pickOpts(u, ship, g, nT = 40, nF = 8) { // skąd: swoje składy z towarem, oferty graczy, firmy-sprzedawcy
  const ok = okLoc(u, ship), me = USER && USER.uid, res = [], U = G[g].u;
  for (const lid in S.L) { if (!ok(LOC[lid])) continue;
    for (const st of stores(S.L[lid])) if ((st.inv[g] || 0) > 1e-3) { const [la, lo] = ship ? [LOC[lid].la, LOC[lid].lo] : stPos(lid, st);
      res.push({ k: 'st', lid, id: st.id, la, lo, g, have: st.inv[g], n: `📦 ${st.n} (${LOC[lid].n}) — ${uq(st.inv[g], g)}` }); } }
  for (const o of OFF) if (o.g === g && o.left > 1e-6 && o.uid !== me && ok(LOC[o.lid]))
    res.push({ k: 'of', lid: o.lid, id: o.id, la: ship ? LOC[o.lid].la : o.la, lo: ship ? LOC[o.lid].lo : o.lo, g, have: o.left, pr: o.price, n: `👤 ${clean(o.name || '?')} (${LOC[o.lid].n}) — ${mL(o.price, o.lid)}/${U} · ${uq(o.left, g)}` });
  townsNear(u.at, ship, nT).flatMap(id => firmsOf(id).filter(f => f.k !== 'hurtw' && f.gs.includes(g))).map(f => ({ f, p: fPrice(S, f, g) * 1.15 })).sort((a, b) => a.p - b.p).slice(0, nF)
    .forEach(({ f, p }) => res.push({ k: 'f', lid: f.lid, id: f.id, la: ship ? LOC[f.lid].la : f.la, lo: ship ? LOC[f.lid].lo : f.lo, g, pr: p, n: `🏪 ${f.n} (${LOC[f.lid].n}) — ${mL(p, f.lid)}/${U}` }));
  return res;
}
function dropOpts(u, ship, g, pick, nT = 45, nF = 10) { // dokąd: firmy i gracze, którzy kupują, albo swoje składy
  const ok = okLoc(u, ship), res = [], U = G[g].u, from = pick ? pick.lid : u.at;
  townsNear(from, ship, nT).flatMap(id => buyers(id, g)).map(f => ({ f, p: fPrice(S, f, g) })).sort((a, b) => b.p - a.p).slice(0, nF)
    .forEach(({ f, p }) => res.push({ k: 'f', lid: f.lid, id: f.id, la: ship ? LOC[f.lid].la : f.la, lo: ship ? LOC[f.lid].lo : f.lo, g, pr: p,
      n: `${f.player ? '👤' : ctFor(f.id, g) ? '📄' : '🏪'} ${f.n} (${LOC[f.lid].n}) — ${mL(ctFor(f.id, g) ? ctFor(f.id, g).price : p, f.lid)}/${U}${f.player ? ` · chce ${uq(f.left, g)}` : ''}` }));
  for (const lid in S.L) { if (!ok(LOC[lid])) continue;
    for (const st of stores(S.L[lid])) if (st.k !== 'y' && !(pick && pick.k === 'st' && pick.id === st.id && pick.lid === lid)) { const [la, lo] = ship ? [LOC[lid].la, LOC[lid].lo] : stPos(lid, st);
      res.push({ k: 'st', lid, id: st.id, la, lo, g, n: `📦 ${st.n} (${LOC[lid].n}) — wolne ${qty(stFreeOf(st))} t` }); } }
  return res;
}
function revEst(f, g, q, lid) {
  if (f.player) return f.price * Math.min(q, f.left) * (1 - taxOf(lid));
  let r = 0, qq = q; const c = ctFor(f.id, g);
  if (c) { const left = Math.max(0, c.per - (c.done[cDay(S, c)] || 0)), qc = Math.min(qq, left); r += qc * c.price; qq -= qc; }
  return (r + (qq > 0 ? fPrice(S, f, g, qq / 2) * qq : 0)) * (1 + .04 * S.perk.sell) * (1 - taxOf(lid));
}
// ===== TRANSPORT: nowy kurs — mapa + panel od dołu =====
const VIC = { van: '🚐', truck: '🚚', tir: '🚛', law4: '🚚', law8: '🚛', law12: '🚛' };
const uIc = (u, ship) => ship ? '🚢' : VIC[u.k] || '🚚';
const GIC = { paliwo: '⛽', ropa: '🛢️', opony: '🛞', chipy: '💻', auta: '🚗', stal: '🔩', wegiel: '⚫', ruda: '🪨' };
const gIc = g => GIC[g] || (DEP.find(x => x.id === GDEP(g)) || {}).i || '📦';
const stIc = st => st.k === 'm' ? '🏬' : st.k === 'y' ? '🧱' : (DEP.find(x => x.id === (B[st.o.t] || {}).d) || {}).i || '🏭';
const idleU = u => u.st === 'idle' && !u.r && !u.pend;
const allU = () => [...S.veh.map(u => [u, false]), ...S.ships.map(u => [u, true])];
const uFind = (id, ship) => (ship ? S.ships : S.veh).find(x => x.id == id);
const uHere = u => u.pos || [LOC[u.at].la, LOC[u.at].lo];
const dKm = (u, p) => { const h = uHere(u); return kmLL(h[0], h[1], p[0], p[1]); };
const stripN = sp => sp ? String(sp.n || '').replace(/^\p{Extended_Pictographic}\uFE0F?\s*/u, '').replace(/ —.*/, '') : '';
const DPST = { send: ['Skąd', 'Towar', 'Dokąd', 'Kurs'], buy: ['Towar', 'Od kogo', 'Dokąd', 'Kurs'], in: ['Dokąd', 'Towar', 'Skąd', 'Kurs'] };
const spec = x => { const o = { k: x.k, lid: x.lid, id: x.id, la: x.la, lo: x.lo, g: x.g, n: x.n2 || x.n }; for (const k of ['pr', 'have', 'vid', 'ship']) if (x[k] !== undefined) o[k] = x[k]; return o; };
const gsTxt = gs => gs.slice(0, 2).map(([g, q]) => `${uq(q, g)} ${G[g].n.toLowerCase()}`).join(', ') + (gs.length > 2 ? ` i ${gs.length - 2} więcej` : '');
function dpSources(g) { // Twoje składy z towarem i pojazdy z ładunkiem (dla grupy: też puste składy zakładów — ich wyroby)
  const res = [], grp = ui.dp && ui.dp.grp;
  for (const lid in S.L) for (const st of stores(S.L[lid])) {
    const gs = Object.entries(st.inv).filter(([k, q]) => G[k] && q > 1e-3 && (!g || k === g)).sort((a, b) => b[1] * G[b[0]].p - a[1] * G[a[0]].p);
    if (grp && st.k === 'b' && B[st.o.t]) for (const k in B[st.o.t].out) if (G[k] && (!g || k === g) && !gs.some(x => x[0] === k)) gs.push([k, 0]);
    if (!gs.length) continue;
    const [la, lo] = stPos(lid, st);
    res.push({ k: 'st', lid, id: st.id, la, lo, n: st.n, n2: `${st.n} (${LOC[lid].n})`, ic: stIc(st), gs, val: gs.reduce((a, [k, q]) => a + q * G[k].p, 0) });
  }
  if (!grp) for (const [u, ship] of allU()) if (u.st === 'idle' && !u.r && !u.pend && u.q > 0 && G[u.g] && (!g || u.g === g)) {
    const [la, lo] = uHere(u);
    res.push({ k: 'veh', vid: u.id, ship, lid: u.at, la, lo, g: u.g, have: u.q, n: uName(u, ship), n2: `${uName(u, ship)} (ładunek)`, ic: uIc(u, ship), gs: [[u.g, u.q]], val: u.q * G[u.g].p });
  }
  return res.sort((a, b) => b.val - a.val);
}
function iqHint(d, P, cap, have) { const g = P.g, x = +d.iqX || 0, who = d.grp ? 'Grupa' : 'Pojazd', tw = stockAt(S, P.drop.lid, g, rqSkip({ pk: P.pick }, P.drop.lid)), ln = esc(LOC[P.drop.lid].n);
  if (d.iqM === 'need') { const nh = needH(P.drop.lid, g);
    return nh > 1e-9 ? `Zakłady w ${esc(LOC[P.drop.lid].n)} biorą teraz ~${uq(nh, g)}/h, więc zapas na ${fmt(x)} h to ok. <b>${uq(nh * x, g)}</b>. ${who} dowozi, gdy go ubywa — gdy zakłady rosną albo stają, ilość zmienia się sama.${nh * x > cap + 1e-6 ? ` <span class="neg">Magazyn zmieści tylko ${uq(cap, g)}.</span>` : ''}`
      : `<span class="neg">Żaden Twój zakład w ${esc(LOC[P.drop.lid].n)} nie bierze teraz: ${G[g].n.toLowerCase()}.</span> Zlecenie zacznie wozić, gdy taki zakład ruszy.`; }
  if (d.iqM === 'fix') return `Gdy w ${ln} (magazyny i zakłady, które tego używają) będzie mniej niż ${uq(x / 2, g)} — połowa — ${who.toLowerCase()} przywiezie całe ${uq(x, g)}${x > P.mx + 1e-9 ? ` (${Math.ceil(x / Math.max(1e-9, P.mx))} ${pl(Math.ceil(x / Math.max(1e-9, P.mx)), 'kurs', 'kursy', 'kursów')} po ${uq(P.mx, g)})` : ''}. Teraz jest ${uq(tw, g)}.${x > cap + 1e-6 ? ` <span class="neg">To więcej, niż mieści magazyn (${uq(cap, g)}).</span>` : ''}`
    + (() => { const nh = needH(P.drop.lid, g); return nh > 1e-9 ? ` <br>Zakłady biorą ~${uq(nh, g)}/h — połowa (${uq(x / 2, g)}) starczy na ${durTxt(x / 2 / nh * 36e5)}.` : ''; })();
  return (d.iqM === 'tot' ? `${who} przywiezie łącznie ${uq(x, g)} (ok. ${Math.max(1, Math.ceil(x / Math.max(1e-9, P.mx)))} ${pl(Math.ceil(x / Math.max(1e-9, P.mx)), 'kurs', 'kursy', 'kursów')} po ${uq(P.mx, g)}), potem trasa się kończy, a pojazdy wracają do garażu.${x > cap - have + 1e-6 ? ` <span class="neg">W magazynie zmieści się jeszcze tylko ${uq(Math.max(0, cap - have), g)}.</span>` : ''}`
    : `Gdy w ${ln} (magazyny i zakłady, które tego używają) jest mniej niż ${uq(x, g)}, ${who.toLowerCase()} dowozi brakującą ilość. Teraz jest ${uq(tw, g)}, magazyn mieści ${uq(cap, g)}.${x > cap + 1e-6 ? ` <span class="neg">To więcej, niż mieści magazyn.</span>` : ''}`)
    + (() => { const nh = needH(P.drop.lid, g); if (!(nh > 1e-9)) return ''; const h = x / nh;
      return ` <br>Zakłady w ${esc(LOC[P.drop.lid].n)} biorą ~${uq(nh, g)}/h — towar z magazynu od razu przechodzi do zakładu${x > 0 ? `, ${uq(x, g)} starczy na ${durTxt(h * 36e5)}` : ''}.${x > 0 && h < 12 && P.mx > x * 1.5 ? ` <span class="neg">Pojazd zabierze ${uq(P.mx, g)} naraz — ustaw więcej, żeby nie jeździł po małe ilości.</span>` : ''}`; })(); }
// ===== IMPORT z całego świata: statek, pociąg, samolot albo TIR przewoźnika — bez własnych statków i samolotów =====
// czasy morskie, kolejowe i lotnicze skrócone ×10 (statek Chiny→Polska ~3 doby gry zamiast ~30 dni); TIR jedzie jak Twoje ciężarówki
const IMK = 10, IM_FREE_D = 2, IM_STOR = 1.5; // terminal: 2 doby za darmo, potem $1,5 za tonę na dobę
const IMM = {
  sea: { n: 'Statek kontenerowy', ic: '🚢', tn: 'port', d: 'najtaniej, najwolniej; port → port' },
  rail: { n: 'Pociąg towarowy', ic: '🚆', tn: 'terminal kolejowy', d: 'szybciej niż statek, taniej niż samolot; ten sam kontynent, od 1500 km' },
  air: { n: 'Samolot cargo', ic: '✈️', tn: 'lotnisko cargo', d: 'najszybciej, płacisz za każdy kilogram' },
  road: { n: 'TIR przewoźnika', ic: '🚛', tn: 'pod Twój magazyn', d: 'od drzwi do drzwi, ten sam ląd, do 6000 km' } };
const IMC = {};
const imAll = (k, f) => IMC[k] || (IMC[k] = LOCS.filter(f));
const imPorts = () => imAll('p', l => l.port && (l.pop || 0) >= 30000), imAirs = () => imAll('a', l => (l.pop || 0) >= 250000), imRails = () => imAll('r', l => (l.pop || 0) >= 150000);
const imSrcC = () => imAll('s', l => (l.pop || 0) >= 300000); // miasta, w których szukamy sprzedawców
const gcL = (a, b) => kmLL(a.la, a.lo, b.la, b.lo);
const landG = ld => ld === 'eu:L0' || ld === 'as:L0' ? 'EA' : ld; // Europa i Azja kontynentalna — jeden ląd (pociąg Chiny–Europa, TIR)
const imBan = (c, to) => ['KP', 'IR', 'SY'].includes(c) || (EU.has(to) && ['RU', 'BY'].includes(c)); // sankcje
function imNear(list, A, ld) { let b = null, bd = Infinity; for (const l of list) { if (ld != null && l.ld !== ld) continue; const d = gcL(A, l); if (d < bd) { bd = d; b = l; } } return b; }
function imTerms(m, cc) { // terminale w kraju docelowym
  const top = (f, n) => LOCS.filter(l => l.cc === cc && f(l)).sort((a, b) => (b.pop || 0) - (a.pop || 0)).slice(0, n);
  if (m === 'sea') return top(l => l.port && (l.pop || 0) >= 30000, 8);
  if (m === 'air') { const r = top(l => (l.pop || 0) >= 250000, 8); return r.length ? r : top(() => true, 2); }
  if (m === 'rail') { const r = top(l => (l.pop || 0) >= 150000, 8); return r.length ? r : top(() => true, 2); }
  return [];
}
function imQuote(o, m, to, q, g) { // koszt i czas importu: o = { lid, f } sprzedawca, to = miasto terminalu (TIR: miasto magazynu)
  const A = LOC[o.lid], Z = LOC[to]; if (!A || !Z || !o.f || !(q > 0)) return { ok: 0, why: '—' };
  const tn = q * G[g].w; let km = 0, pre = 0, h = 0, perT = 0, mn = 0, via = '';
  if (m === 'sea') { if (!Z.port) return { ok: 0, why: 'to nie jest port' }; const op = imNear(imPorts(), A, A.ld) || imNear(imPorts(), A); if (!op || gcL(A, op) > 2500) return { ok: 0, why: 'brak portu w pobliżu sprzedawcy' };
    if (op.id === Z.id) return { ok: 0, why: 'ten sam port' }; pre = gcL(A, op) * 1.25; km = gcL(op, Z) * 1.7; h = (km / 550 + 5 + pre / 600) * 24 / IMK; perT = 30 + .006 * km + .06 * pre; mn = 500; via = `${op.n} → ${Z.n}`; }
  else if (m === 'rail') { if (landG(A.ld) !== landG(Z.ld)) return { ok: 0, why: 'inny kontynent' }; if (gcL(A, Z) < 1500) return { ok: 0, why: 'poniżej 1500 km — taniej TIR-em' };
    const oh = (A.pop || 0) >= 150000 ? A : imNear(imRails(), A, A.ld) || A; pre = gcL(A, oh) * 1.25; km = gcL(oh, Z) * 1.25; h = (km / 650 + 3 + pre / 600) * 24 / IMK; perT = 60 + .028 * km + .06 * pre; mn = 800; via = `${oh.n} → ${Z.n}`; }
  else if (m === 'air') { const oa = (A.pop || 0) >= 250000 ? A : imNear(imAirs(), A, A.ld) || imNear(imAirs(), A); if (oa.id === Z.id) return { ok: 0, why: 'to samo miasto' };
    pre = gcL(A, oa) * 1.25; km = gcL(oa, Z); h = (km / 800 + 36 + pre / 70) / IMK; perT = 500 + .4 * km + .06 * pre; mn = 250; via = `${oa.n} → ${Z.n}`; }
  else { if (landG(A.ld) !== landG(Z.ld)) return { ok: 0, why: 'inny kontynent — nie dojedzie' }; km = gcL(A, Z) * 1.25; if (km > 6000) return { ok: 0, why: 'ponad 6000 km — za daleko na TIR' };
    h = km / 70 + 6; perT = 20 + .06 * km; mn = 300; via = `${A.n} → ${Z.n}`; }
  const pu = fPrice(S, o.f, g, -q / 2) * 1.15, buy = pu * q, fr = Math.max(mn, perT * tn), duty = dutyOf(o.lid, to, g, q), cus = A.cc !== Z.cc && !(EU.has(A.cc) && EU.has(Z.cc)) ? 120 : 0, ins = buy * .003;
  return { ok: 1, h, t: h * HOUR, km, fr, duty, cus, ins, buy, pu, tot: buy + fr + duty + cus + ins, via };
}
function imOffers(g, cc) { // najtańsi sprzedawcy na świecie (najwyżej 2 miasta z kraju), bez kraju docelowego
  const k = g + cc + S.hour; if (ui.imOC && ui.imOC.k === k) return ui.imOC.r;
  const res = [], per = {};
  for (const l of imSrcC()) { if (l.cc === cc || imBan(l.cc, cc)) continue; let best = null, bp = Infinity;
    for (const f of firmsOf(l.id)) if (f.k !== 'hurtw' && f.gs.includes(g)) { const p = fPrice(S, f, g) * 1.15; if (p < bp) { bp = p; best = f; } }
    if (best) res.push({ lid: l.id, f: best, pu: bp }); }
  res.sort((a, b) => a.pu - b.pu); const out = [];
  for (const o of res) { const c = LOC[o.lid].cc; if ((per[c] || 0) >= 2) continue; per[c] = (per[c] || 0) + 1; out.push(o); if (out.length >= 30) break; }
  ui.imOC = { k, r: out }; return out;
}
const imMags = cc => { const r = []; for (const lid in S.L) if (LOC[lid].cc === cc) for (const st of stores(S.L[lid])) if (st.k === 'm') r.push({ lid, st }); return r; };
function imBest(o, g, q, cc, tp) { // najtańszy dostępny transport do kraju cc (terminal najbliżej punktu tp)
  let b = null;
  for (const m of ['sea', 'rail', 'road', 'air']) { const to = m === 'road' ? (imMags(cc)[0] || {}).lid : (imTerms(m, cc).sort((x, y) => gcL(tp, x) - gcL(tp, y))[0] || {}).id; if (!to) continue;
    const Q = imQuote(o, m, to, q, g); if (Q.ok && (!b || Q.tot < b.Q.tot)) b = { m, to, Q }; }
  return b;
}
function imOpen(g, lid) { // planer importu; lid — miejscowość magazynu, do którego towar ma trafić
  const tl = lid && S.L[lid] ? lid : (Object.keys(S.L).find(l => imMags(LOC[l].cc).length) || S.hl);
  ui.im = { g: g || null, cc: LOC[tl].cc, tl, o: null, m: null, to: null, mid: null, q: 0 }; imSheet();
}
function imSheet() {
  const I = ui.im, m = $('modal'); if (!I) { m.hidden = true; return; } m.hidden = false;
  const ccs = [...new Set(Object.keys(S.L).map(l => LOC[l].cc))], tp = LOC[I.tl] || LOC[S.hl], g = I.g;
  let h = `<div class="sheet imS"><div class="row"><b class="grow" style="font-size:18px">🌍 Import z zagranicy</b><button class="btn s" data-a="close">Zamknij</button></div>
    <div class="mut small" style="margin:2px 0 10px">Kupujesz u firmy na drugim końcu świata, a przewoźnik dowozi towar statkiem, pociągiem, samolotem albo TIR-em — nie potrzebujesz własnych. Towar czeka w terminalu w Twoim kraju, a Twoje ciężarówki odbierają go przez Przywóz.</div>
    <div class="row" style="gap:8px"><div class="grow"><label class="f">Towar</label><select data-in="imG"><option value="">— wybierz —</option>${DEP.map(dp => `<optgroup label="${dp.n}">${GK.filter(x => GDEP(x) === dp.id).map(x => `<option value="${x}" ${x === g ? 'selected' : ''}>${G[x].n}</option>`).join('')}</optgroup>`).join('')}</select></div>
      <div style="flex:0 0 40%"><label class="f">Do kraju</label><select data-in="imCc">${ccs.map(c => `<option value="${c}" ${c === I.cc ? 'selected' : ''}>${flag(c)} ${esc(cName(c))}</option>`).join('')}</select></div></div>`;
  if (!g) { m.innerHTML = h + '<div class="card mut" style="margin-top:12px">Wybierz towar, a pokażę, gdzie na świecie jest najtańszy i ile kosztuje transport.</div></div>'; return; }
  const offs = imOffers(g, I.cc), w = G[g].w, cur = curOf(I.tl), cash = wal(S, cur) / rate(cur, S);
  if (!(I.q > 0)) { const p0 = offs[0] ? offs[0].pu : price(g); I.q = fl(Math.max(Math.min(24 / w, cash * .1 / Math.max(1e-9, p0)), Math.min(1 / w, 24 / w))); }
  const ranked = offs.map(o => ({ o, b: imBest(o, g, I.q, I.cc, tp) })).filter(x => x.b).sort((a, b) => a.b.Q.tot - b.b.Q.tot).slice(0, 10);
  h += `<label class="f">Ile (${esc(G[g].u)})</label><div class="iqRow"><input type="number" min="0" step="any" inputmode="decimal" data-in="imQ" value="${+I.q.toFixed(3)}" aria-label="Ilość"><span>≈ ${qty(I.q * w)} t</span>
      ${[[1, '1 t'], [5, '5 t'], [24, 'TIR 24 t'], [26, 'kontener 26 t']].map(([t, n]) => `<button data-a="imQk" data-v="${t / w}">${n}</button>`).join('')}</div>`;
  h += `<h2>Skąd kupić <span class="mut small">· z transportem do: ${flag(I.cc)} ${esc(cName(I.cc))}</span></h2>`;
  if (!ranked.length) h += `<div class="card mut">Nikt na świecie nie sprzedaje teraz tego towaru albo nie da się go tu dowieźć.</div>`;
  h += ranked.map(({ o, b }) => { const l = LOC[o.lid], on = I.o && I.o.lid === o.lid && I.o.fid === o.f.id;
    return `<button class="imO ${on ? 'on' : ''}" data-a="imO" data-l="${o.lid}" data-id="${esc(o.f.id)}"><span class="grow"><b>${flag(l.cc)} ${esc(l.n)}</b><small>${esc(o.f.n)} · ${esc(cName(l.cc))} · ${mH(o.pu)} za ${esc(G[g].u)}</small></span>
      <span class="imOr"><b>${mH(b.Q.tot / I.q)}</b><small>z transportem · ${IMM[b.m].ic} ${durTxt(b.Q.t)}</small></span></button>`; }).join('');
  const sel = I.o && offs.find(o => o.lid === I.o.lid && o.f.id === I.o.fid);
  if (sel) {
    const opts = ['sea', 'rail', 'air', 'road'].map(md => { let to = null, Q;
      if (md === 'road') { const mg = imMags(I.cc); const x = (I.m === 'road' && I.mid && mg.find(y => y.st.id === I.mid && y.lid === I.to)) || mg.sort((a, b) => gcL(tp, LOC[a.lid]) - gcL(tp, LOC[b.lid]))[0]; to = x ? x.lid : null; Q = to ? imQuote(sel, md, to, I.q, g) : { ok: 0, why: 'nie masz magazynu w tym kraju' }; }
      else { const ts = imTerms(md, I.cc).sort((a, b) => gcL(tp, a) - gcL(tp, b)); to = I.m === md && I.to && ts.some(t => t.id === I.to) ? I.to : ts[0] ? ts[0].id : null; Q = to ? imQuote(sel, md, to, I.q, g) : { ok: 0, why: `brak: ${IMM[md].tn}` }; }
      return { md, to, Q }; });
    if (!I.m || !opts.find(x => x.md === I.m && x.Q.ok)) { const c = opts.filter(x => x.Q.ok).sort((a, b) => a.Q.tot - b.Q.tot)[0]; if (c) { I.m = c.md; I.to = c.to; } }
    const A = LOC[sel.lid], own = A.ld === tp.ld, okm = gcL(A, tp) * 1.25, hasMag = imMags(I.cc).length > 0;
    h += `<h2>Transport</h2><div class="imM">${opts.map(x => `<button class="${I.m === x.md ? 'on' : ''}" data-a="imM" data-v="${x.md}" ${x.Q.ok ? '' : 'disabled'}><span>${IMM[x.md].ic}</span><b>${IMM[x.md].n}</b>
      <small>${x.Q.ok ? `${durTxt(x.Q.t)} · ${mH(x.Q.fr)}` : esc(x.Q.why)}</small></button>`).join('')}
      <button class="imOwn" data-a="imOwn" ${own && hasMag ? '' : 'disabled'}><span>🚚</span><b>Własny transport</b><small>${own ? hasMag ? `Twoja ciężarówka jedzie po towar · ~${kmTxt(okm)} w jedną stronę, ok. ${durTxt(okm / 70 * HOUR)} jazdy · bez cła w UE, płacisz paliwo i kierowcę` : 'najpierw postaw magazyn w tym kraju' : 'inny kontynent — tylko statek albo samolot'}</small></button></div>`;
    const cur1 = opts.find(x => x.md === I.m && x.Q.ok);
    if (cur1) {
      if (I.m === 'road') { const mg = imMags(I.cc); if (!I.mid || !mg.some(y => y.st.id === I.mid)) { const x = mg.find(y => y.lid === cur1.to) || mg[0]; I.mid = x.st.id; I.to = x.lid; }
        h += `<label class="f">Do magazynu</label><select data-in="imMag">${mg.map(y => `<option value="${y.lid}|${y.st.id}" ${y.st.id === I.mid && y.lid === I.to ? 'selected' : ''}>${esc(LOC[y.lid].n)} — ${esc(y.st.n)} (wolne ${qty(stFreeOf(y.st))} t)</option>`).join('')}</select>`; }
      else { I.to = cur1.to; const ts = imTerms(I.m, I.cc).sort((a, b) => gcL(tp, a) - gcL(tp, b));
        h += `<label class="f">${IMM[I.m].tn[0].toUpperCase() + IMM[I.m].tn.slice(1)} — tu odbiorą Twoje ciężarówki</label><select data-in="imTo">${ts.map(t => `<option value="${t.id}" ${t.id === I.to ? 'selected' : ''}>${esc(t.n)} · ${kmTxt(gcL(tp, t))} od ${esc(tp.n)}</option>`).join('')}</select>`; }
      h += `<div id="imSum">${imSum()}</div>`;
    }
  }
  m.innerHTML = h + '</div>';
}
function imSum() { // podsumowanie zamówienia (aktualizowane przy wpisywaniu ilości)
  const I = ui.im, g = I && I.g, o = I && I.o && imOffers(g, I.cc).find(x => x.lid === I.o.lid && x.f.id === I.o.fid); if (!o || !I.m || !I.to) return '';
  const Q = imQuote(o, I.m, I.to, I.q, g); if (!Q.ok) return `<div class="warn">${esc(Q.why)}</div>`;
  const cur = curOf(I.to), ok = canL(I.to, Q.tot), eta = S.clock + Q.t;
  return `<div class="card imSumC"><div class="v2Mr"><span>Towar: ${uq(I.q, g)} × ${mH(Q.pu)}</span><b>${mH(Q.buy)}</b></div>
    <div class="v2Mr"><span>Fracht ${IMM[I.m].ic} ${esc(Q.via)} (${kmTxt(Q.km)})</span><b>${mH(Q.fr)}</b></div>
    ${Q.duty ? `<div class="v2Mr"><span>Cło</span><b>${mH(Q.duty)}</b></div>` : ''}<div class="v2Mr"><span>Ubezpieczenie${Q.cus ? ' i odprawa celna' : ''}</span><b>${mH(Q.ins + Q.cus)}</b></div>
    <div class="v2Mr" style="border-top:1px solid var(--line);margin-top:4px;padding-top:8px"><span><b>Razem</b> (płacisz w ${cur})</span><b>${mH(Q.tot)}</b></div>
    <div class="mut small" style="margin-top:6px">Dotrze: dzień ${Math.floor((S.hour + Q.t / HOUR) / 24) + 1}, ${new Date(eta).toTimeString().slice(0, 5)} — za ${durTxt(Q.t)}${I.m === 'road' ? ', prosto do magazynu' : `. Potem 2 doby w terminalu za darmo, dalej ${mH(IM_STOR)} za tonę na dobę. Odbierasz ciężarówkami: Transport → Przywóz → Skąd: terminal`}.</div>
    ${ok ? '' : `<div class="warn" style="margin-top:8px">Za mało ${cur} — wymień w kantorze (Rynek).</div>`}</div>
    <button class="btn p fbSend" data-a="imBuy" ${ok && I.q > 0 ? '' : 'disabled'}>Zamów import — ${mH(Q.tot)}</button>`;
}
function imBuy() {
  const I = ui.im, g = I && I.g, o = I && I.o && imOffers(g, I.cc).find(x => x.lid === I.o.lid && x.f.id === I.o.fid); if (!o || !I.m || !I.to || !(I.q > 0)) return;
  const Q = imQuote(o, I.m, I.to, I.q, g); if (!Q.ok) { toast(Q.why); return; }
  if (!canL(I.to, Q.tot)) { toast(`Za mało ${curOf(I.to)} — wymień w kantorze`); return; }
  payC(S, curOf(I.to), Q.tot); fin(S, 'zak', -Q.buy); fin(S, 'imp', -(Q.fr + Q.duty + Q.cus + Q.ins));
  fq(S, 3, g, I.q); pxAdd(S, g, 'b', Q.tot, I.q); const fm = (S.fm = S.fm || {})[o.f.id] || (S.fm[o.f.id] = {}); fm[g] = (fm[g] || 0) - I.q; if (S.m[g]) S.m[g].sat -= I.q * .02; mkAdd(o.f, g, -I.q);
  (S.imp = S.imp || []).push({ id: 'im' + S.nid++, g, q: I.q, left: I.q, m: I.m, from: o.lid, fn: o.f.n, to: I.to, mid: I.m === 'road' ? I.mid : null, t0: S.clock, t1: S.clock + Q.t, st: 'go', tot: Q.tot });
  addNews(S, `🌍 Import: ${uq(I.q, g)} ${G[g].n} z ${LOC[o.lid].n} (${cName(LOC[o.lid].cc)}) — ${IMM[I.m].ic} ${IMM[I.m].n}, dotrze za ${durTxt(Q.t)} do: ${LOC[I.to].n}`);
  toast(`🌍 Zamówiono — ${IMM[I.m].ic} dotrze za ${durTxt(Q.t)}`); ui.im = null; $('modal').hidden = true; save(); render(true);
}
function imEnd(s, id, skip) { // import odebrany do końca: trasy, które z niego brały, kończą się
  rqKill(s, t => t.pk && t.pk.k === 'imp' && t.pk.id === id, skip);
}
function imTick(s) { // co godzinę: dotarcie do terminalu (TIR: rozładunek w magazynie)
  if (!s.imp || !s.imp.length) return;
  for (const x of s.imp) { if (x.st !== 'go' || s.clock < x.t1 || !G[x.g]) continue; x.st = 'term'; x.freeT = s.clock + IM_FREE_D * DAY;
    if (((x.m === 'road' && !x.xo) || x.dap) && s.L[x.to]) { const put = fl(putL(s.L[x.to], x.g, x.left, x.mid, false, `import ${IMM.road.n}`)); x.left = fl(x.left - put);
      addNews(s, `🚛 Import dojechał: ${uq(put, x.g)} ${G[x.g].n} w magazynie (${LOC[x.to].n})${x.left > 1e-6 ? ` — ${uq(x.left, x.g)} nie zmieściło się i czeka przy magazynie` : ''}`); }
    else addNews(s, `📦 ${IMM[x.m].ic} Dotarło do terminalu ${LOC[x.to].n}: ${uq(x.left, x.g)} ${G[x.g].n}. Odbierz ciężarówkami: Transport → Przywóz. Za darmo przez ${IM_FREE_D} doby.`); }
  const gone = s.imp.filter(x => x.st === 'term' && x.left <= 1e-6); if (gone.length) { s.imp = s.imp.filter(x => !gone.includes(x)); gone.forEach(x => imEnd(s, x.id)); }
}
function imStor(s) { // raz na dobę: składowe w terminalu po darmowych 2 dobach
  for (const x of s.imp || []) if (x.st === 'term' && x.left > 1e-6 && s.clock > (x.freeT || 0) && LOC[x.to]) { const f = Math.max(20, IM_STOR * x.left * G[x.g].w); payC(s, x.cur || curOf(x.to), f); fin(s, 'imp', -f); }
}
function vImports() { // Transport: importy w drodze i w terminalach
  const L = S.imp || []; if (!L.length) return `<div class="imBar"><span class="grow"><b>🌍 Import z zagranicy</b><small>statek, pociąg, samolot albo TIR — bez własnych</small></span><button class="btn s" data-a="imOpen">Nowy import</button></div>`;
  return `<h2 style="display:flex;align-items:center;gap:8px"><span class="grow">🌍 Import</span><button class="btn s" data-a="imOpen">Nowy import</button></h2>${L.map(x => { const k = clamp((S.clock - x.t0) / Math.max(1, x.t1 - x.t0), 0, 1), fr = x.st === 'term' ? Math.max(0, (x.freeT || 0) - S.clock) : 0;
    return `<div class="card imC"><div class="row"><span class="grow"><b>${IMM[x.m].ic} ${uq(x.st === 'term' ? x.left : x.q, x.g)} ${G[x.g].n}</b><small class="mut" style="display:block">${esc(LOC[x.from] ? LOC[x.from].n : '?')} → ${esc(LOC[x.to] ? LOC[x.to].n : '?')} · ${esc(x.fn)}</small></span>
      ${x.st === 'term' ? `<button class="btn s p" data-a="dpNew" data-v="in">Odbierz</button>` : `<span class="mut small">za ${durTxt(x.t1 - S.clock)}</span>`}</div>
      ${x.st === 'go' ? `<div class="wkBar" style="margin-top:8px"><i style="width:${(k * 100).toFixed(1)}%"></i></div>` : `<div class="mut small" style="margin-top:6px">${x.xo ? 'U sprzedawcy — odbierz ciężarówkami' : `W terminalu${x.m === 'road' ? ' przy magazynie' : ''}`} — ${fr > 0 ? `składowanie za darmo jeszcze ${durTxt(fr)}` : `<span class="neg">składowe ${mH(Math.max(20, IM_STOR * x.left * G[x.g].w))}/dobę</span>`}</div>`}</div>`; }).join('')}`;
}

function dpTargets() { // przywóz: tylko Twoje magazyny; najpierw te na działce z zakładem, który coś zużywa (wsad od razu)
  const res = [];
  for (const lid in S.L) { const L = S.L[lid], CM = cxMap(L); for (const st of stores(L)) { if (st.k !== 'm') continue;
    const bs = L.bld.filter(b => (CM[b.p] ?? b.p) === (CM[st.o.id] ?? st.o.id) && B[b.t]), ins = [...new Set(bs.flatMap(b => Object.keys(B[b.t].in || {})).filter(g => G[g]))], [la, lo] = stPos(lid, st);
    res.push({ k: 'st', lid, id: st.id, la, lo, n: st.n, n2: `${st.n} (${LOC[lid].n})`, ic: stIc(st), free: stFreeOf(st), ins,
      sub: `${esc(LOC[lid].n)} · ${bs.length ? `na działce: ${bs.map(b => B[b.t].n).join(', ')}${ins.length ? ' — wsad od razu' : ''}` : 'sam magazyn — do zakładów dowozi wózek'}` }); } }
  return res.sort((a, b) => (b.ins.length > 0) - (a.ins.length > 0) || b.free - a.free);
}
function dpInSrc(g, drop) { // przywóz: Twoje składy z tym towarem (dla grupy też zakłady, które go wytwarzają) + sprzedawcy; ten sam ląd
  const ld = LOC[drop.lid].ld, dk = x => kmLL(drop.la, drop.lo, x.la, x.lo);
  const own = dpSources(g).filter(x => x.k === 'st' && !(x.lid === drop.lid && x.id === drop.id) && LOC[x.lid].ld === ld)
    .map(x => ({ ...x, g, q: (x.gs.find(y => y[0] === g) || [g, 0])[1], d: dk(x), own: 1 })).sort((a, b) => a.d - b.d);
  const imps = (S.imp || []).filter(x => x.st === 'term' && x.left > 1e-6 && x.g === g && LOC[x.to] && LOC[x.to].ld === ld).map(x => { const l = LOC[x.to];
    return { k: 'imp', lid: x.to, id: x.id, la: l.la, lo: l.lo, g, have: x.left, q: x.left, n: `Terminal ${l.n} (${IMM[x.m].n.toLowerCase()})`, n2: `${IMM[x.m].ic} Terminal: ${l.n}`, ic: IMM[x.m].ic, own: 1, imp: 1, d: dk({ la: l.la, lo: l.lo }) }; });
  const sl = dpSellers(g).filter(x => LOC[x.lid].ld === ld).map(x => ({ ...x, d: dk(x) }));
  return [...imps, ...own, ...sl, ...contSellers(g, { ...LOC[drop.lid], la: drop.la, lo: drop.lo }, sl).map(x => ({ ...x, d: dk(x) }))];
}
function dpVehs(pick) { // wolne pojazdy: ten sam ląd (statki — w porcie tej miejscowości), najbliższe najpierw
  if (pick.k === 'veh') { const u = uFind(pick.vid, pick.ship); return u ? [[u, !!pick.ship]] : []; }
  const l = LOC[pick.lid], p = [pick.la, pick.lo], r = [];
  for (const [u, ship] of allU()) { if (!idleU(u) || u.q > 0) continue;
    if (ship ? u.at === pick.lid && !!(S.L[pick.lid] && S.L[pick.lid].port) : LOC[u.at].ld === l.ld) r.push([u, ship]); }
  return r.sort((a, b) => (a[1] - b[1]) || dKm(a[0], p) - dKm(b[0], p));
}
function dpU() {
  const d = ui.dp; if (!d || !d.pick) return null;
  if (d.grp) { const gr = (S.vg || []).find(x => x.id === d.grp.id), vs = gr ? gr.vs.map(id => S.veh.find(v => v.id === id)).filter(u => u && LOC[u.at].ld === LOC[d.pick.lid].ld) : [];
    const ok = d.g ? vs.filter(v => !noCarry(v, false, d.g)) : vs, u = ok.find(v => v.id == d.vid) || ok.sort((a, b) => uCapG(b, false, d.g) - uCapG(a, false, d.g) || uCap(b, false) - uCap(a, false))[0] || vs[0]; if (u) d.vid = u.id; return u ? [u, false] : null; }
  if (d.addQ && d.vid != null) { const u = uFind(d.vid, !!d.ship); if (u) return [u, !!d.ship]; } // kolejne zlecenie — ten pojazd, nawet gdy jest w trasie
  const v0 = dpVehs(d.pick).filter(([u, sh]) => d.m !== 'in' || !sh), vc = d.g ? v0.filter(([u, sh]) => !noCarry(u, sh, d.g)) : v0, vs = vc.length ? vc : v0; let x = vs.find(([u, sh]) => u.id == d.vid && sh === !!d.ship);
  if (!x && vs[0]) { x = vs[0]; d.vid = x[0].id; d.ship = x[1]; }
  return x || null;
}
const adjSp = (sp, ship) => ship && sp && sp.k !== 'veh' ? { ...sp, la: LOC[sp.lid].la, lo: LOC[sp.lid].lo } : sp;
function contSellers(g, ref, skip) { // dalej na tym samym kontynencie: firmy w dużych miastach — jedzie Twój pojazd
  const ld = ref.ld, near = new Set((skip || []).map(x => x.id)), res = [], per = {}, w = G[g].w;
  for (const l of imSrcC()) { if (l.ld !== ld || imBan(l.cc, LOC[ref.id] ? LOC[ref.id].cc : '')) continue; let best = null, bp = Infinity;
    for (const f of firmsOf(l.id)) if (f.k !== 'hurtw' && f.gs.includes(g) && !near.has(f.id)) { const p = fPrice(S, f, g) * 1.15; if (p < bp) { bp = p; best = f; } }
    if (best) { const d = gcL(ref, l) * 1.25; res.push({ k: 'f', lid: l.id, id: best.id, la: best.la, lo: best.lo, g, pr: bp, n: best.n, n2: `${best.n} (${l.n})`, ic: '🚚', far: 1, d, e: bp + .1 * w * d }); } }
  res.sort((a, b) => a.e - b.e); const out = [];
  for (const x of res) { const c = LOC[x.lid].cc; if ((per[c] || 0) >= 2) continue; per[c] = (per[c] || 0) + 1; out.push(x); if (out.length >= 8) break; }
  return out;
}
function dpSellers(g) { // kto sprzedaje: oferty graczy i firmy w okolicy Twoich miejscowości (najtaniej najpierw)
  const me = USER && USER.uid, towns = new Set(), res = [], base = Object.keys(S.L).length ? Object.keys(S.L) : [S.hl];
  for (const lid of base) for (const t of townsNear(lid, false, 14)) towns.add(t);
  for (const o of OFF) if (o.g === g && o.left > 1e-6 && o.uid !== me && LOC[o.lid])
    res.push({ k: 'of', lid: o.lid, id: o.id, la: o.la || LOC[o.lid].la, lo: o.lo || LOC[o.lid].lo, g, have: o.left, pr: o.price, n: `Gracz ${clean(o.name || '?')}`, n2: `👤 ${clean(o.name || '?')} (${LOC[o.lid].n})`, ic: '👤', pl: 1 });
  [...towns].flatMap(id => firmsOf(id).filter(f => f.k !== 'hurtw' && f.gs.includes(g))).map(f => ({ f, p: fPrice(S, f, g) * 1.15 })).sort((a, b) => a.p - b.p).slice(0, 18)
    .forEach(({ f, p }) => res.push({ k: 'f', lid: f.lid, id: f.id, la: f.la, lo: f.lo, g, pr: p, n: f.n, n2: `${f.n} (${LOC[f.lid].n})`, ic: '🏪' }));
  return res;
}
function dpStores(u, ship, g, pick) { // Twoje składy z wolnym miejscem; najpierw zakłady, które zużywają ten towar
  const ok = okLoc(u, ship), res = [], p = [pick.la, pick.lo];
  for (const lid in S.L) { if (!ok(LOC[lid])) continue;
    for (const st of stores(S.L[lid])) { if (st.k === 'y' || (pick.k === 'st' && pick.id === st.id && pick.lid === lid)) continue;
      const fr = stFreeOf(st); if (fr < G[g].w * .01) continue;
      const [la, lo] = ship ? [LOC[lid].la, LOC[lid].lo] : stPos(lid, st), use = st.k === 'b' && !!(B[st.o.t].in || {})[g];
      res.push({ k: 'st', lid, id: st.id, la, lo, g, n: st.n, n2: `${st.n} (${LOC[lid].n})`, ic: stIc(st), free: fr, use, d: kmLL(p[0], p[1], la, lo) }); } }
  return res.sort((a, b) => b.use - a.use || a.d - b.d);
}
function dpDrops(u, ship, g, pick) { // kto kupuje (firmy, gracze, kontrakty) + Twoje składy
  const p = [pick.la, pick.lo], qm = Math.min(uCapG(u, ship, g), pick.have ?? (pick.k === 'st' ? ((stById(S.L[pick.lid], pick.id) || { inv: {} }).inv[g] || 0) : Infinity));
  const fs = dropOpts(u, ship, g, pick, 45, 14).filter(x => x.k === 'f').map(x => {
    const f = firmById(x.lid, x.id); if (!f) return null; const c = ctFor(f.id, g);
    return { ...x, n: f.n, n2: `${f.n} (${LOC[x.lid].n})`, ic: f.player ? '👤' : c ? '📄' : '🏪', pl: f.player ? 1 : 0, ct: !!c, pr: c ? c.price : f.player ? f.price : fPrice(S, f, g), rev: revEst(f, g, qm, x.lid), left: f.player ? f.left : null, d: kmLL(p[0], p[1], x.la, x.lo) };
  }).filter(Boolean);
  const ok = okLoc(u, ship);
  for (const c of (S.ct || []).filter(c => c.st === 'on' && c.g === g && LOC[c.lid] && ok(LOC[c.lid]))) { // przyjęte kontrakty — zawsze na liście
    if (fs.some(y => y.id === c.fid && y.lid === c.lid)) continue; const f = c.kind === 'p' ? { id: c.fid, la: c.la, lo: c.lo, n: c.fn } : firmById(c.lid, c.fid); if (!f) continue;
    const la = ship ? LOC[c.lid].la : f.la, lo = ship ? LOC[c.lid].lo : f.lo;
    fs.push({ k: 'f', lid: c.lid, id: f.id, la, lo, g, n: f.n, n2: `${f.n} (${LOC[c.lid].n})`, ic: '📄', pl: 0, ct: true, pr: c.price, rev: c.kind === 'p' ? Math.min(qm, ctLeft(c)) * c.price * (1 - taxOf(c.lid)) : revEst(f, g, qm, c.lid), left: null, d: kmLL(p[0], p[1], la, lo) });
  }
  return [...fs.filter(y => y.ct), ...fs.filter(y => !y.ct), ...dpStores(u, ship, g, pick)];
}
function dpGoods(pick) {
  if (!pick) return [];
  if (pick.k === 'veh') { const u = uFind(pick.vid, pick.ship); return u && u.q > 0 ? [[u.g, u.q]] : []; }
  const st = stById(S.L[pick.lid], pick.id); if (!st) return [];
  const gs = Object.entries(st.inv).filter(([g, q]) => G[g] && q > 1e-3).sort((a, b) => b[1] * G[b[0]].p - a[1] * G[a[0]].p);
  if (ui.dp && ui.dp.grp && st.k === 'b' && B[st.o.t]) for (const g in B[st.o.t].out) if (G[g] && !gs.some(x => x[0] === g)) gs.push([g, 0]);
  return gs;
}
function dpPlan() { // pełny plan kursu: dojazd, odbiór, jazda, rozładunek, koszty
  const d = ui.dp, x = dpU(); if (!x || !d.pick || !d.drop || !G[d.g]) return null;
  const [u, ship] = x, here = uHere(u), pick = adjSp(d.pick, ship), drop = adjSp(d.drop, ship);
  let have = Infinity;
  if (pick.k === 'st') { const st = stById(S.L[pick.lid], pick.id); have = st ? st.inv[d.g] || 0 : 0; }
  else if (pick.k === 'veh') have = u.q; else if (pick.k === 'of') have = pick.have; else if (pick.k === 'imp') { const x = (S.imp || []).find(y => y.id === pick.id); have = x ? x.left : 0; }
  const mx = qI(d.g, fl(Math.min(uCapG(u, ship, d.g), d.rt && pick.k === 'st' ? Infinity : have))), q = qI(d.g, clamp(fl(iqOn(d) && d.rt && pick.k !== 'imp' ? mx : d.q ?? mx), 0, mx)), pp = spPos(pick), dp = spPos(drop);
  const leg0 = pick.k !== 'veh' && !(ship ? u.at === pick.lid : near(here, pp));
  const r0 = leg0 ? rtGet(rkey(here, pp)) : null, r1 = rtGet(rkey(pp, dp));
  const P = { u, ship, here, pick, drop, g: d.g, q, mx, have, pp, dp, leg0, r0, r1, ready: (!leg0 || !!r0) && !!r1 };
  if (!P.ready) return P;
  const tn = q * G[d.g].w;
  const T0 = leg0 ? planTimes(S, u, ship, { from: u.at, to: pick.lid, rt: r0, endT: tn }) : null;
  const T1 = planTimes(S, u, ship, { from: pick.lid, to: drop.lid, rt: r1, g: d.g, q, ldT: leg0 || pick.k === 'veh' ? 0 : tn, endT: tn });
  const sf = pick.k === 'f' ? firmById(pick.lid, pick.id) : null, fr = drop.k === 'f' ? firmById(drop.lid, drop.id) : null;
  Object.assign(P, { T0, T1, fee: (T0 ? T0.fee : 0) + T1.fee, tt: (T0 ? T0.tot : 0) + T1.tot, km: (r0 ? r0.km : 0) + r1.km, duty: T1.duty,
    buyC: pick.k === 'f' ? (sf ? fPrice(S, sf, d.g, -q / 2) * 1.15 : pick.pr || 0) * q : pick.k === 'of' ? pick.pr * q : 0,
    rev: fr ? revEst(fr, d.g, q, drop.lid) : String(drop.id).startsWith('k:') ? ktRev(drop, q) : 0, est: !!(r1.est || (r0 && r0.est)) });
  P.net = P.rev - P.buyC - P.fee;
  return P;
}
function dpRow(x, i, on, right) {
  return `<button class="place ${on ? 'on' : ''}" data-a="dpSel" data-i="${i}" style="--i:${Math.min(i, 10)}"><span class="pi">${x.ic}</span>
    <span class="grow"><div class="pn">${esc(x.n)}</div><div class="ps">${x.sub}</div></span>${right ? `<span class="pr">${right}</span>` : ''}</button>`;
}
const pinC = { me: '#3FD0E0', pl: '#B07CFF', fix: '#FFFFFF', ct: '#22C55E' };
function priceCol(v) { return v > .66 ? '#4ADE8A' : v > .33 ? '#FFD25E' : '#FF6A5A'; }
function vDispatch() {
  const d = ui.dp, names = DPST[d.m], key = d.m + d.st, anim = ui.dpAnim !== key && !RM; if (ui.dpAnim !== key) ui.dpTop = true; ui.dpAnim = key;
  let h = `<div class="dpw${anim ? ' anim' + (d.dir < 0 ? ' back' : '') : ''}"><div class="steps">${names.map((n, i) => `${i ? `<span class="ln ${i <= d.st ? 'done' : ''}${i === d.st ? ' now' : ''}"></span>` : ''}<button class="${i < d.st ? 'done' : i === d.st ? 'on' : ''}" data-a="dpStep" data-v="${i}" ${i > d.st ? 'disabled' : ''}><i>${i < d.st ? '✓' : i + 1}</i>${n}</button>`).join('')}</div>`;
  h += `<div class="dpb">`;
  if (d.grp) { const gr = (S.vg || []).find(x => x.id === d.grp.id); h += `<div class="ctPick on" style="margin-bottom:10px"><span class="pi">👥</span><span class="grow"><b>Trasa dla grupy „${esc(gr ? gr.n : '?')}”</b><small>${gr && gr.sch[d.grp.i] ? `okno ${winTxt(gr.sch[d.grp.i])}` : ''} · ${gr ? gr.vs.length : 0} pojazdów</small></span><button class="lnk" data-a="grpBack">wróć</button></div>`; }
  const pts = [], lines = []; let body = '';
  const fixPt = (sp, t) => sp && pts.push({ la: sp.la, lo: sp.lo, c: pinC.fix, t, i: -1, on: 1 });
  const S0 = d.m === 'send' ? 0 : 1; // krok wyboru „skąd”
  if (d.m === 'send' && d.st === 0) { // --- skąd: tylko Twoje miejsca ---
    const src = ui.dpPts = dpSources(d.fixG ? d.g : null), cts = (S.ct || []).filter(c => c.st === 'on' && LOC[c.lid]);
    if (d.ct) { const c = cts.find(x => x.id === d.ct); if (c) { body += `<div class="ctPick on"><span class="pi">📄</span><span class="grow"><b>Dostawa na kontrakt</b><small>${esc(c.fn)} (${esc(LOC[c.lid].n)}) · ${G[c.g].n} · dziś brakuje ${uq(ctLeft(c), c.g)}</small></span><button class="lnk" data-a="dpNew" data-v="send">zmień</button></div>`; fixPt(d.fixD, stripN(d.fixD)); } }
    else if (cts.length) body += `<div class="dph">Dostarcz na kontrakt</div>` + cts.map(c => { const fd = ctDrop(c); if (fd) pts.push({ la: fd.la, lo: fd.lo, c: pinC.ct, t: 'Kontrakt: ' + c.fn, i: -1, on: 0 });
      return `<button class="ctPick" data-a="ctSend" data-id="${esc(c.id)}"><span class="pi">📄</span><span class="grow"><b>${esc(c.fn)}</b><small>${esc(LOC[c.lid].n)} · ${G[c.g].n} · dziś brakuje ${uq(ctLeft(c), c.g)} · ${mL(c.price, c.lid)}/${G[c.g].u}</small></span><span class="ctGo">Wybierz</span></button>`; }).join('');
    body += `<div class="dph"${cts.length && !d.ct ? ' style="margin-top:14px"' : ''}>Skąd zabrać towar?</div><div class="dpsub">${d.fixG ? `Twoje składy, w których jest: ${G[d.g].n.toLowerCase()}.` : 'Twoje magazyny, zakłady i pojazdy z ładunkiem.'} Wybierz z listy albo dotknij punktu na mapie.</div>`;
    body += src.map((x, i) => { x.sub = `${esc(LOC[x.lid].n)} · ${gsTxt(x.gs)}`; pts.push({ la: x.la, lo: x.lo, c: pinC.me, t: x.n, i, on: d.pick && sameSp(d.pick, x) ? 1 : 0 });
      return dpRow(x, i, d.pick && sameSp(d.pick, x), `<b>${mL(x.val, x.lid)}</b><small>wartość</small>`); }).join('')
      || `<div class="card"><b>${d.fixG ? `Nie masz teraz: ${G[d.g].n.toLowerCase()}` : 'Twoje składy są puste'}</b><div class="mut small" style="margin-top:4px">Poczekaj, aż zakłady coś wyprodukują, albo kup towar u firmy.</div><div class="btns"><button class="btn b" data-a="dpNew" data-v="buy">🛒 Zakupy</button></div></div>`;
  } else if (d.m === 'send' && d.st === 1) { // --- towar ---
    const gs = dpGoods(d.pick);
    fixPt(d.pick, stripN(d.pick));
    body += `<div class="dph">Co wieziesz?</div><div class="dpsub">${esc(stripN(d.pick))}</div>`;
    body += gs.length ? `<div class="tiles">${gs.map(([g, q], i) => `<button class="tile ${g === d.g ? 'on' : ''}" data-a="dpG" data-g="${g}" style="--i:${i}"><span class="ti">${gIc(g)}</span><b>${G[g].n}</b><small>${uq(q, g)}</small><span class="tq">${mL(q * lBase(S, d.pick.lid, g), d.pick.lid)}</span></button>`).join('')}</div>`
      : `<div class="card mut">Tu już nic nie ma. Wróć i wybierz inne miejsce.</div>`;
  } else if (d.m === 'buy' && d.st === 0) { // --- zakupy: towar ---
    const need = [...new Set(Object.values(S.L).flatMap(L => L.bld.flatMap(b => Object.keys(B[b.t].in || {}))))].filter(g => G[g]);
    const dep = d.dep || (need.length ? 'need' : DEP[0].id), gs = dep === 'need' ? need : GK.filter(g => GDEP(g) === dep);
    body += `<div class="dph">Co chcesz kupić?</div><div class="dpsub">Pojazd pojedzie do sprzedawcy i przywiezie towar do Twojego składu.</div>`;
    body += `<div class="chips">${need.length ? `<button class="${dep === 'need' ? 'on' : ''}" data-a="dpDep" data-v="need">Dla Twoich zakładów</button>` : ''}${DEP.filter(x => GK.some(g => GDEP(g) === x.id)).map(x => `<button class="${dep === x.id ? 'on' : ''}" data-a="dpDep" data-v="${x.id}">${x.i} ${x.n}</button>`).join('')}</div>`;
    body += `<div class="tiles">${gs.map((g, i) => `<button class="tile ${g === d.g ? 'on' : ''}" data-a="dpG" data-g="${g}" style="--i:${Math.min(i, 14)}"><span class="ti">${gIc(g)}</span><b>${G[g].n}</b><small>${G[g].u}</small><span class="tq">${mL(lBase(S, S.hl, g), S.hl)}</span></button>`).join('')}</div>`;
  } else if (d.m === 'buy' && d.st === 1) { // --- zakupy: od kogo ---
    const near = dpSellers(d.g), gr0 = d.grp && (S.vg || []).find(x => x.id === d.grp.id), v0 = gr0 && S.veh.find(u => gr0.vs.includes(u.id)), ref = LOC[v0 ? v0.home : Object.keys(S.L)[0] || S.hl] || LOC[S.hl], sl = ui.dpPts = [...near, ...contSellers(d.g, ref, near)], prs = sl.map(x => x.pr), mn = Math.min(...prs), mx = Math.max(...prs), iFar = sl.findIndex(x => x.far);
    body += `<div class="dph">Od kogo: ${G[d.g].n.toLowerCase()}</div><div class="dpsub">Firmy i gracze w okolicy Twoich miejscowości, najtaniej na górze. Niżej — dalej na kontynencie: Twój pojazd jedzie tam po towar.</div>`;
    body += sl.map((x, i) => { const v = mx > mn ? 1 - (x.pr - mn) / (mx - mn) : .5, dn = Math.min(...Object.keys(S.L).map(l => km(l, x.lid)), 9e9), hd = i === iFar ? `<div class="lblrow" style="margin-top:8px"><label class="f">Dalej na kontynencie — Twój pojazd jedzie po towar</label></div>` : '';
      x.sub = `${esc(LOC[x.lid].n)}${dn < 9e9 ? ` · ${kmTxt(dn)} od Ciebie` : ''}${x.have ? ` · ma ${uq(x.have, d.g)}` : ''}`;
      pts.push({ la: x.la, lo: x.lo, c: x.pl ? pinC.pl : priceCol(v), t: x.n, i, on: d.pick && sameSp(d.pick, x) ? 1 : 0 });
      return hd + dpRow(x, i, d.pick && sameSp(d.pick, x), `<b class="${v > .66 ? 'ok' : ''}">${mL(x.pr, x.lid)}</b><small>za ${G[d.g].u}</small>`); }).join('')
      || `<div class="card mut">Na tym kontynencie nikt tego nie sprzedaje. Sprowadź z zagranicy.</div>`;
    body += `<button class="btn imBtn" data-a="imOpen" data-g="${d.g}">🌍 Sprowadź z zagranicy — statek, pociąg, samolot, TIR</button>`;
  } else if (d.m === 'in' && d.st === 0) { // --- przywóz: dokąd ---
    const tg = ui.dpPts = dpTargets();
    body += `<div class="dph">Do którego magazynu?</div><div class="dpsub">Przywóz jest do magazynu. Zakład na tej samej działce bierze z niego od razu; zakład na innej działce — wózkiem, z czasem przejazdu.</div>`;
    body += tg.map((x, i) => { pts.push({ la: x.la, lo: x.lo, c: pinC.me, t: x.n, i, on: d.drop && sameSp(d.drop, x) ? 1 : 0 });
      return dpRow(x, i, d.drop && sameSp(d.drop, x), `<b>${qty(x.free)} t</b><small>wolne</small>`); }).join('') || `<div class="card"><b>Nie masz magazynu</b><div class="mut small" style="margin-top:4px">Postaw magazyn na działce: Budowa → miejscowość → działka → Magazyn. Najlepiej na tej samej działce co zakład — wtedy wsad trafia do produkcji od razu.</div></div>`;
  } else if (d.m === 'in' && d.st === 1) { // --- przywóz: towar ---
    const st = stById(S.L[d.drop.lid], d.drop.id), pid = st && st.k === 'm' ? st.o.id : null, bs = (S.L[d.drop.lid] || { bld: [] }).bld.filter(b => B[b.t]).sort((a, b) => (b.p === pid) - (a.p === pid)), need = [...new Set(bs.flatMap(b => Object.keys(B[b.t].in || {})).filter(g => G[g]))];
    const dep = d.dep || (need.length ? 'need' : DEP[0].id), gs = dep === 'need' ? need : GK.filter(g => GDEP(g) === dep), ld = LOC[d.drop.lid].ld;
    const own = g => { let q = 0; for (const lid in S.L) if (LOC[lid].ld === ld) for (const x of stores(S.L[lid])) if (!(lid === d.drop.lid && x.id === d.drop.id)) q += x.inv[g] || 0; return q; };
    fixPt(d.drop, stripN(d.drop));
    body += `<div class="dph">Co przywieźć?</div><div class="dpsub">Do: ${esc(stripN(d.drop))}${st ? ` · wolne ${qty(stFreeOf(st))} t` : ''}</div>`;
    body += `<div class="chips">${need.length ? `<button class="${dep === 'need' ? 'on' : ''}" data-a="dpDep" data-v="need">Potrzebne w zakładach</button>` : ''}${DEP.filter(x => GK.some(g => GDEP(g) === x.id)).map(x => `<button class="${dep === x.id ? 'on' : ''}" data-a="dpDep" data-v="${x.id}">${x.i} ${x.n}</button>`).join('')}</div>`;
    body += `<div class="tiles">${gs.map((g, i) => { const q = own(g); return `<button class="tile ${g === d.g ? 'on' : ''}" data-a="dpG" data-g="${g}" style="--i:${Math.min(i, 14)}"><span class="ti">${gIc(g)}</span><b>${G[g].n}</b><small>${q > 1e-3 ? `masz ${uq(q, g)}` : 'kupisz u firmy'}</small><span class="tq">${mL(lBase(S, d.drop.lid, g), d.drop.lid)}</span></button>`; }).join('')}</div>`;
  } else if (d.m === 'in' && d.st === 2) { // --- przywóz: skąd ---
    const src = ui.dpPts = dpInSrc(d.g, d.drop), nOwn = src.filter(x => x.own).length, sl = src.filter(x => !x.own), prs = sl.map(x => x.pr), mn = Math.min(...prs), mx = Math.max(...prs), iFar = src.findIndex(x => x.far), nNear = src.filter(x => !x.own && !x.far).length;
    fixPt(d.drop, stripN(d.drop));
    body += `<div class="dph">Skąd: ${G[d.g].n.toLowerCase()}?</div><div class="dpsub">Do: ${esc(stripN(d.drop))}. Twoje składy — najbliższe na górze; sprzedawcy — najtańsi na górze.</div>`;
    body += src.map((x, i) => { const on = d.pick && sameSp(d.pick, x);
      if (x.own) { x.sub = `${esc(LOC[x.lid].n)} · ${kmTxt(x.d)}${x.q > 1e-3 ? ` · jest ${uq(x.q, d.g)}` : ' · wytwarza (teraz pusto)'}`; pts.push({ la: x.la, lo: x.lo, c: pinC.me, t: x.n, i, on: on ? 1 : 0 }); }
      else { const v = mx > mn ? 1 - (x.pr - mn) / (mx - mn) : .5; x.v = v; x.sub = `${esc(LOC[x.lid].n)} · ${kmTxt(x.d)}${x.have ? ` · ma ${uq(x.have, d.g)}` : ''}`; pts.push({ la: x.la, lo: x.lo, c: x.pl ? pinC.pl : priceCol(v), t: x.n, i, on: on ? 1 : 0 }); }
      return `${i === 0 && nOwn ? '<div class="lblrow"><label class="f">Twoje składy i importy</label></div>' : ''}${i === nOwn && nNear ? `<div class="lblrow" style="margin-top:8px"><label class="f">Kup w okolicy (${nNear})</label></div>` : ''}${i === iFar ? `<div class="lblrow" style="margin-top:8px"><label class="f">Dalej na kontynencie — Twój pojazd jedzie po towar (${src.length - iFar})</label></div>` : ''}`
        + dpRow(x, i, on, x.own ? `<small>${x.imp ? 'Twój import' : 'Twój skład'}</small>` : `<b class="${x.v > .66 ? 'ok' : ''}">${mL(x.pr, x.lid)}</b><small>za ${G[d.g].u}</small>`); }).join('')
      || `<div class="card mut">Nie masz tego towaru na tym lądzie i nikt w okolicy go nie sprzedaje. Wybierz inny towar.</div>`;
    if (d.pick && !dpU()) body += `<div class="warn">Brak wolnego pojazdu na tym lądzie.</div>`;
    body += `<button class="btn imBtn" data-a="imOpen" data-g="${d.g}" data-l="${d.drop.lid}">🌍 Sprowadź z zagranicy — statek, pociąg, samolot, TIR</button>`;
  } else if (d.st === 2) { // --- czym i dokąd ---
    const x = dpU();
    fixPt(d.pick, stripN(d.pick));
    body += `<div class="dph">${d.m === 'send' ? 'Dokąd zawieźć?' : 'Do którego składu?'}</div><div class="dpsub">${G[d.g].n} z: ${esc(stripN(d.pick))}</div>`;
    if (!x) {
      body += `<div class="card"><b>Brak wolnego pojazdu</b><div class="mut small" style="margin-top:4px">Na tym lądzie nie ma wolnego pojazdu${d.pick.k !== 'veh' && LOC[d.pick.lid].port ? ' ani statku w tym porcie' : ''}. Kup pojazd w garażu albo poczekaj, aż któryś wróci.</div>
        <div class="btns"><button class="btn p" data-a="dpGarage">Kup pojazd</button></div></div>`;
    } else {
      const [u, ship] = x, vs = dpVehs(d.pick), pk = adjSp(d.pick, ship);
      if (vs.length > 1) body += `<label class="f">Pojazd</label><div class="vpick">${vs.slice(0, 10).map(([v, sh]) => `<button class="${v === u ? 'on' : ''}" data-a="dpVeh" data-id="${v.id}" data-sh="${sh ? 1 : ''}"><b>${uIc(v, sh)} ${uName(v, sh)}</b><small>${noCarry(v, sh, d.g) ? '🚫 nie wozi tego · ' : ''}${capTxt(v, sh)} · ${kmTxt(dKm(v, [pk.la, pk.lo]))} stąd</small></button>`).join('')}</div>`;
      else body += `<div class="mut small" style="margin:0 0 8px">${uIc(u, ship)} ${uName(u, ship)} · ładowność ${capTxt(u, ship)}</div>`;
      const list = ui.dpPts = d.m === 'send' ? dpDrops(u, ship, d.g, pk) : dpStores(u, ship, d.g, pk);
      if (d.fixD && !list.some(y => sameSp(y, d.fixD))) list.unshift({ ...d.fixD, n: stripN(d.fixD), ic: d.fixD.ct ? '📄' : '👤', pl: d.fixD.ct ? 0 : 1, pr: d.fixD.pr, d: kmLL(pk.la, pk.lo, d.fixD.la, d.fixD.lo) });
      const prs = list.filter(y => y.pr).map(y => y.pr), mn = Math.min(...prs), mx = Math.max(...prs);
      pts.push({ la: uHere(u)[0], lo: uHere(u)[1], c: '#FFB23E', t: uName(u, ship), i: -1, on: 1 });
      body += `<div class="lblrow" style="margin-top:4px"><label class="f">${d.m === 'send' ? `Kupujący i Twoje składy (${list.length})` : `Twoje składy (${list.length})`}</label></div>`;
      body += list.map((y, i) => {
        const isSt = y.k === 'st', v = !isSt && mx > mn ? (y.pr - mn) / (mx - mn) : .5;
        const cc = y.ct && ctFor(y.id, d.g);
        const fo = !isSt && !y.pl && firmById(y.lid, y.id);
        y.sub = `${esc(LOC[y.lid].n)} · ${kmTxt(y.d || 0)}${isSt ? ` · wolne ${qty(y.free)} t${y.use ? ' · zużywa ten towar' : ''}` : cc ? ` · <span class="pos">kontrakt — dziś brakuje ${uq(ctLeft(cc), d.g)}</span>` : y.left ? ` · chce ${uq(y.left, d.g)}` : ''}${fo && mkCrowd(fo, d.g) ? ' · <span class="neg">👥 inni gracze tu sprzedają</span>' : ''}`;
        pts.push({ la: y.la, lo: y.lo, c: isSt ? pinC.me : y.ct ? pinC.ct : y.pl ? pinC.pl : priceCol(v), t: y.ct ? 'Kontrakt: ' + y.n : y.n, i, on: d.drop && sameSp(d.drop, y) ? 1 : 0 });
        return dpRow(y, i, d.drop && sameSp(d.drop, y), isSt ? `<small>Twój skład</small>` : `<b class="${v > .66 ? 'ok' : ''}">${mL(y.pr, y.lid)}</b><small>${y.rev ? '≈ ' + mL(y.rev, y.lid) : 'za ' + G[d.g].u}</small>`);
      }).join('') || `<div class="card mut">${d.m === 'send' ? 'W okolicy nikt tego nie kupuje i nie masz wolnego składu.' : 'Nie masz składu z wolnym miejscem na tym lądzie. Postaw magazyn na działce.'}</div>`;
    }
  } else { // --- kurs: podsumowanie ---
    const P = dpPlan();
    if (!P) { d.st = 2; return vDispatch(); }
    const { u, ship } = P;
    pts.push({ la: P.here[0], lo: P.here[1], c: '#FFB23E', t: uName(u, ship), i: -1, on: 1 }); fixPt(P.pick, stripN(P.pick)); fixPt(P.drop, stripN(P.drop));
    body += `<div class="rtl"><div><small>${P.leg0 ? 'Odbiór' : 'Start'}</small><b>${esc(stripN(P.pick))}</b><span>${esc(LOC[P.pick.lid].n)}</span></div>
      <div class="rtrk"><i></i><em style="animation-delay:-${(Date.now() % 3200) / 1000}s">${uIc(u, ship)}</em></div><div><small>Cel</small><b>${esc(stripN(P.drop))}</b><span>${esc(LOC[P.drop.lid].n)}</span></div></div>`;
    body += `<div class="row" style="margin:2px 0 6px"><span class="grow mut small">${uIc(u, ship)} ${uName(u, ship)} · ${capTxt(u, ship)}</span><button class="lnk" data-a="dpStep" data-v="2">zmień</button></div>`;
    if (noCarry(u, ship, P.g)) body += `<div class="warn">🚫 ${noCarry(u, ship, P.g)}.${LAW[P.g] ? ' Kup lawetę: Transport › Pojazdy — laweta (4 auta) albo autotransporter (8 lub 12 aut).' : ''}</div>`;
    if (d.m === 'in' && !d.grp) { const vs = dpVehs(d.pick).filter(([v, sh]) => !sh); if (vs.length > 1) body += `<div class="vpick">${vs.slice(0, 10).map(([v, sh]) => `<button class="${v === u ? 'on' : ''}" data-a="dpVeh" data-id="${v.id}" data-sh=""><b>${uIc(v, sh)} ${uName(v, sh)}</b><small>${noCarry(v, sh, d.g) ? '🚫 nie wozi tego · ' : ''}${capTxt(v, sh)} · ${kmTxt(dKm(v, [P.pp[0], P.pp[1]]))} od odbioru</small></button>`).join('')}</div>`; }
    if (P.pick.k === 'veh') body += `<div class="flow">W pojeździe: <em>${uq(P.q, P.g)} ${G[P.g].n}</em></div>`;
    else if (iqOn(d) && d.rt && P.pick.k !== 'imp') body += `<div class="mut small" style="margin:4px 0 8px">Ładunek na kurs liczy zlecenie (niżej) — do ${uq(P.mx, P.g)} naraz${LAW[P.g] && !ship ? ' na lawecie' : ''}.</div>`;
    else body += `<label class="f">Ilość: ${G[P.g].n.toLowerCase()}</label><div class="qty"><input type="range" min="0" max="${P.mx}" step="${SZT(P.g) || P.mx > 50 ? 1 : P.mx > 5 ? .1 : .001}" value="${P.q}" data-in="dpQ" style="--p:${P.mx ? P.q / P.mx * 100 : 0}%"><span class="qv" id="dpQv">${uq(P.q, P.g)}</span></div>
      <div class="mut small">${LAW[P.g] && !ship ? `${P.q * LAW[P.g]} z ${VEH[u.k].sl || 0} miejsc na lawecie` : `${qty(P.q * G[P.g].w)} t z ${qty(P.mx * G[P.g].w)} t`}${P.have < Infinity ? ` · w składzie teraz ${uq(P.have, P.g)}` : ''}${SZT(P.g) ? ' · tylko całe sztuki' : ''}</div>`;
    if (!P.ready) {
      body += `<div class="card" style="margin-top:12px;display:flex;gap:10px;align-items:center"><span class="spin s" style="border-top-color:var(--acc)"></span><span>Liczę trasę po drogach…</span></div>`;
      Promise.all([P.leg0 ? fetchRoute(P.here, P.pp, ship) : null, fetchRoute(P.pp, P.dp, ship)]).then(() => render(true));
    } else {
      if (P.r0) lines.push({ k: 'l0', geo: P.r0.geo }); lines.push({ k: 'l1', geo: P.r1.geo });
      const cur = u.at, res = P.rev || P.buyC;
      body += `<div class="sum">
        <div style="--i:0"><span>Dystans</span><b>${kmTxt(P.km)}</b></div>
        <div style="--i:1"><span>Czas do celu${TCFG.m !== 'local' && TCFG.k > 1 ? ` (na zegarku ${durTxt(P.tt * 1e3 / TCFG.k)})` : ''}</span><b>${durTxt(P.tt * 1e3)}</b><small class="tsp">${[['załadunek', (P.T0 ? P.T0.end : 0) + P.T1.ld], ['jazda', (P.T0 ? P.T0.drive + P.T0.pk : 0) + P.T1.drive + P.T1.pk], ['rozładunek', P.T1.end]].filter(x => x[1] >= 30).map(x => `${x[0]} ${durTxt(x[1] * 1e3)}`).join(' · ')}</small></div>
        <div style="--i:2"><span>Transport${P.duty ? ' (z cłem)' : ''}</span><b>${mL(P.fee, cur)}</b></div>
        <div style="--i:3"><span>${P.buyC ? 'Zakup towaru' : P.rev ? 'Sprzedaż (po podatku)' : 'Rozładunek'}</span><b>${P.buyC ? mL(P.buyC, P.pick.lid) : P.rev ? mL(P.rev, P.drop.lid) : 'do składu'}</b></div>
        ${res ? `<div class="res ${P.net >= 0 ? 'ok' : 'ko'}" style="--i:4"><span>${P.rev ? 'Za kurs: sprzedaż − transport' : 'Razem z transportem'}</span><b>${P.rev ? mH(P.net) : mH(P.buyC + P.fee)}</b></div>` : ''}</div>`;
      if (P.rev) { // ile to naprawdę daje: koszt wytworzenia (już zapłacony) i zarobek na godzinę pracy pojazdu
        const own = false; // koszt produkcji usunięty (v0.40) — nie ma czego doliczać
        const pc = own ? gCost(P.g) * P.q : 0, real = P.net - pc, hrs = (P.tt + P.T1.drive) / 3600; // kurs + powrót
        body += `<div class="card small" style="margin:-2px 0 10px">
          ${own ? `<div class="row"><span class="grow mut">Koszt wyprodukowania tego towaru (liczony przy produkcji)</span><b>≈ ${mH(pc)}</b></div>
          <div class="row" style="margin-top:4px"><span class="grow mut">Zysk razem z produkcją</span><b class="${real >= 0 ? 'pos' : 'neg'}">≈ ${mH(real)}</b></div>` : ''}
          <div class="row" style="margin-top:4px"><span class="grow mut">Na godzinę pracy pojazdu (z powrotem)</span><b class="${(own ? real : P.net) >= 0 ? 'pos' : 'neg'}">≈ ${mH((own ? real : P.net) / Math.max(.1, hrs))}/h</b></div></div>`;
      }
      body += `<div class="mut small">${P.T0 ? `Dojazd po towar ${kmTxt(P.r0.km)} · ${durTxt(P.T0.tot * 1e3)}. ` : ''}Jazda ${durTxt(P.T1.drive * 1e3)}${P.T1.ld ? `, załadunek ${durTxt(P.T1.ld * 1e3)}` : ''}, rozładunek ${durTxt(P.T1.end * 1e3)}${P.T1.pk ? `, korki +${durTxt(P.T1.pk * 1e3)}` : ''}.${P.est ? ' Trasa szacunkowa (brak połączenia z serwerem tras).' : ''}</div>`;
      const canRt = P.pick.k !== 'veh' && !sameSp(P.pick, P.drop);
      if (canRt && !d.grp && !d.addQ) body += `<label class="chk"><input type="checkbox" data-in="dpRt" ${d.rt ? 'checked' : ''}> Powtarzaj w kółko (trasa)</label>`;
      if (d.addQ) body += `<div class="flow" style="margin-top:8px">📋 Kolejne zlecenie dla ${uName(u, ship)} (będzie ${uRq(u).length + 1}.) — pojazd robi zlecenia po kolei, w kółko, i pomija te, które teraz nie potrzebują kursu.</div>`;
      if (canRt && d.rt && P.pick.k === 'st') { const room = stoRoom(S.L[P.pick.lid], P.g), tn = P.q * G[P.g].w;
        body += `<label class="chk"><input type="checkbox" data-in="dpFull" ${d.full ? 'checked' : ''}> Tylko pełny ładunek (${qty(tn)} t)</label><div class="mut small" style="margin:2px 0 0 32px">${d.full
          ? `Pojazd bierze dokładnie ${qty(tn)} t i czeka w składzie, aż tyle będzie.${tn > room + 1e-6 ? ` <span class="neg">Składy w ${esc(LOC[P.pick.lid].n)} zmieszczą tylko ${qty(room)} t — zmniejsz ilość albo rozbuduj magazyn.</span>` : ''}`
          : `Odznaczone: pojazd bierze tyle, ile jest (do ${qty(tn)} t). Gdy skład jest pusty — stoi i czeka na towar.`}</div>`; }
      const sendIq = d.m === 'send' && P.drop.k === 'st' && P.pick.k === 'st';
      if (sendIq && canRt && (d.grp || d.rt) && (!d.iqM || d.iqM === 'all')) { d.iqM = 'all'; body += `<label class="f" style="margin-top:12px">Ile dowieźć?</label>
          <div class="seg3 iqSeg iq5">${IQM5.map(([v, n, t]) => `<button class="${d.iqM === v ? 'on' : ''}" data-a="dpIq" data-v="${v}" title="${t}">${n}</button>`).join('')}</div>
          <div class="mut small">Wozi wszystko, co jest w składzie, w kółko. Wybierz „Pod zapotrzeb.”, żeby dowoził tylko tyle, ile zakłady w ${esc(LOC[P.drop.lid].n)} zużyją — liczy też czas dojazdu.</div>`; }
      else if ((d.m === 'in' || sendIq) && canRt && (d.grp || d.rt)) { const st = stById(S.L[P.drop.lid], P.drop.id), w = G[P.g].w, cap = st ? st.cap / w : 0, have = st ? st.inv[P.g] || 0 : 0, nv = d.grp ? Math.max(1, ((S.vg || []).find(x => x.id === d.grp.id) || { vs: [1] }).vs.length) : 1;
        if (!d.iqM || d.iqM === 'all') d.iqM = 'tot'; if (!(d.iqX > 0)) d.iqX = d.iqM === 'need' ? 24 : d.iqM === 'tot' ? fl(Math.min(P.mx * nv * 5, Math.max(P.mx, (cap - have) || P.mx))) : d.iqM === 'fix' ? fl(Math.min(cap, P.mx * nv)) : fl(Math.max(P.mx, Math.min(cap * .5, P.mx * nv * 4)));
        body += `<label class="f" style="margin-top:12px">${sendIq ? 'Ile dowieźć?' : 'Ile przywieźć?'}</label>
          <div class="seg3 iqSeg ${sendIq ? 'iq5' : 'iq4'}">${(sendIq ? IQM5 : IQM5.slice(1)).map(([v, n, t]) => `<button class="${d.iqM === v ? 'on' : ''}" data-a="dpIq" data-v="${v}" title="${t}">${n}</button>`).join('')}</div>
          <div class="iqRow"><input type="number" min="0" step="any" inputmode="decimal" data-in="dpIqX" value="${+(+d.iqX).toFixed(3)}" aria-label="${d.iqM === 'need' ? 'Zapas na ile godzin' : 'Ilość do przywiezienia'}"><span>${d.iqM === 'need' ? 'h pracy' : esc(G[P.g].u)}</span>${d.iqM === 'need' ? [12, 24, 48].map(n => `<button data-a="dpIqH" data-v="${n}">${n} h</button>`).join('') : [1, 5, 20].map(n => `<button data-a="dpIqK" data-v="${n * nv}">${n * nv} ${pl(n * nv, 'kurs', 'kursy', 'kursów')}</button>`).join('')}</div>
          <div class="mut small" id="iqHint">${iqHint(d, P, cap, have)}</div>`; }
      const ctD = canRt && d.rt && isCtDrop(P.drop, P.g);
      if (ctD) body += `<div class="ctNorm" style="margin:10px 0 4px"><span>📄 Trasa na kontrakt: wozi dokładnie dzienną normę</span></div><label class="f">Po wykonaniu dziennej normy</label><div class="seg3">${CT_AFTER.map(([k2, n]) => `<button class="${(d.after || 'best') === k2 ? 'on' : ''}" data-a="dpAfter" data-v="${k2}">${n}</button>`).join('')}</div><div class="mut small" style="margin:4px 0 6px">${CT_AFTER.find(x => x[0] === (d.after || 'best'))[2]}.</div>`;
      const canAuto = canRt && d.rt && !ctD && P.drop.k === 'f' && !String(P.drop.id).startsWith('o:');
      if (canAuto) body += `<label class="chk"><input type="checkbox" data-in="dpAuto" ${d.auto !== false ? 'checked' : ''}> Sprzedawaj tam, gdzie w okolicy płacą najwięcej</label><div class="mut small" style="margin:2px 0 0 32px">Gdy jedna firma ma za dużo towaru i obniża cenę, pojazd sam pojedzie do innej.</div>`;
      if (P.buyC && !canL(P.pick.lid, P.buyC)) { const c = curOf(P.pick.lid);
        body += c !== homeCur() && fxCan(S, c, P.buyC) ? `<div class="flow" style="margin-top:8px">💱 Płacisz w ${c} (${esc(curName(c))}). Brakującą kwotę gra wymieni sama przy zakupie — z ${homeCur()}, prowizja ${String(SPREAD * 100).replace('.', ',')}%.</div>`
          : `<div class="warn">Masz za mało ${c} na cały zakup — pojazd kupi tyle, na ile starczy. Wymień walutę w kantorze (Rynek).</div>`; }
      if (d.grp) { const gr = (S.vg || []).find(x => x.id === d.grp.id), x = gr && gr.sch[d.grp.i];
        body += `<div class="mut small" style="margin:8px 0 0">Ilość ${P.q >= P.mx - 1e-9 ? 'na pełną ładowność każdego pojazdu' : `${qty(P.q * G[P.g].w)} t na pojazd (najwyżej jego ładowność)`}. Liczby wyżej — dla ${uName(u, false)}.</div>
          <button class="btn p go" data-a="dpGrpSave" ${canRt && P.q > 0 ? '' : 'disabled'}>👥 Zapisz trasę dla grupy „${esc(gr ? gr.n : '')}”${x ? ` · ${winTxt(x)}` : ''}</button>`;
      } else {
      if (d.addQ) body += `<button class="btn p go" data-a="dpGo" ${canRt && P.q > 0 ? '' : 'disabled'}>➕ Dodaj zlecenie ${uRq(u).length + 1}.</button>`; else {
      const dOk = ship || !!drvOn(S, u), ok = P.q > 0 && canL(u.at, P.fee) && (dOk || d.rt);
      if (!ship && dOk && !ui.noDrv) { const dd = drvOn(S, u), rem = dd.sh[0] === dd.sh[1] ? Infinity : ((dd.sh[1] - clockH(S)) + 24) % 24; if ((P.tt + P.T1.drive) / 3600 > rem) body += `<div class="warn">🕐 Kurs z powrotem potrwa dłużej niż zmiana (${esc(dd.n.split(' ')[0])} do ${hhmm(dd.sh[1])}) — kierowca dokończy i wróci do bazy na nadgodzinach (+25%).</div>`; }
      if (!dOk) body += `<div class="warn">${esc(drvWait(S, u))}${d.rt ? ' — trasa ruszy, gdy kierowca zacznie zmianę.' : ''} <button class="lnk" data-a="drvEd" data-id="${u.id}">Kierowcy</button></div>`;
      body += `<button class="btn p go" data-a="dpGo" ${ok ? '' : 'disabled'}><span class="tr">${uIc(u, ship)}</span>${!canL(u.at, P.fee) ? `Za mało ${curOf(u.at)} na transport` : !dOk && !d.rt ? 'Brak kierowcy na zmianie' : canRt && d.rt ? 'Start trasy' : 'Wyślij kurs'}</button>`; } }
    }
  }
  ui.dpMap = pts; ui.dpLines = lines;
  return h + body + `</div></div>`;
}
function vehSheet(id) { // ulepszenia pojazdu: ładowność, spalanie, czas jazdy
  const u = S.veh.find(x => x.id == id); if (!u) return;
  const lv = vLv(u), cur = vUp(u), k = VEH[u.k], c = vUpCost(u), cu = u.st === 'idle' ? u.at : u.home, idle = u.st === 'idle' && !u.pend;
  $('modal').hidden = false;
  $('modal').innerHTML = `<div class="sheet"><div class="row"><b class="grow" style="font-size:18px">${VIC[u.k]} ${uName(u, false)}</b><button class="btn s" data-a="close">Zamknij</button></div>
    <div class="mut small" style="margin:4px 0 8px">${k.sl ? `Laweta: ${k.sl} miejsc na auta (traktor zajmuje 3) · wozi tylko pojazdy` : `Poziom ${lv}/${VUP.length}: ${cur.n.toLowerCase()} · ładowność ${String(uCap(u, false)).replace('.', ',')} t`} · spalanie ${Math.round(k.l100 * (k.sl ? 1 : cur.fuel))} l/100 km</div>
    <div class="card small" style="margin-bottom:10px"><div class="row"><span class="grow mut">Przebieg</span><b>${Math.round(u.odo || 0).toLocaleString('pl-PL')} km</b></div>
      <div class="bar"><i style="width:${Math.min(100, ((u.odo || 0) - (u.svc || 0)) / SVC_KM * 100)}%"></i></div>
      <div class="row" style="margin-top:6px"><span class="grow mut">Przegląd (olej, filtry) za ${Math.max(0, Math.round(SVC_KM - ((u.odo || 0) - (u.svc || 0)))).toLocaleString('pl-PL')} km</span><b>${mL(svcCost(u), u.home)}</b></div></div>
    ${k.sl ? '<div class="mut small">Lawety nie mają ulepszeń — większą pojemność dają większe modele (8 i 12 aut).</div>' : `<div class="vups">${VUP.map((x, i) => { const st = i + 1 < lv ? 'done' : i + 1 === lv ? 'cur' : i === lv ? 'next' : '';
      return `<div class="vu ${st}"><i>${i + 1 <= lv ? '✓' : i + 1}</i><div class="grow"><b>${x.n}</b><div class="mut small">${x.d}</div></div>
        <div class="vun"><b>${String(Math.round(k.cap * x.cap * 100) / 100).replace('.', ',')} t</b><small>${x.fuel > 1 ? `+${Math.round((x.fuel - 1) * 100)}% paliwa` : 'bazowe spalanie'}${x.tm > 1 ? `, +${Math.round((x.tm - 1) * 100)}% czasu` : ''}</small></div></div>`; }).join('')}</div>`}
    ${k.sl ? '' : lv >= VUP.length ? '<div class="mut small" style="margin-top:10px">Pojazd ma wszystkie ulepszenia.</div>' :
      `<div class="btns"><button class="btn p" style="flex:1;min-height:50px" data-a="vUp" data-id="${u.id}" ${!idle || !canL(cu, c) ? 'disabled' : ''}>${!idle ? 'Ulepszysz, gdy pojazd będzie wolny' : `Ulepsz: ${VUP[lv].n.toLowerCase()} — ${mL(c, cu)}`}</button></div>
       <div class="mut small" style="margin-top:6px">Większy ładunek to mniej kursów: paliwo i kierowca kosztują prawie tyle samo, a wieziesz więcej. Załadunek trwa dłużej.</div>`}
    <h2 style="margin-top:18px">Sprzedaż</h2>
    <div class="card small"><div class="row"><span class="grow mut">Dostaniesz (60% ceny z ulepszeniami, mniej przy dużym przebiegu)</span><b>${mL(vSellP(u), cu)}</b></div>
      ${u.q > 0 ? '<div class="warn">Najpierw rozładuj albo sprzedaj towar z pojazdu.</div>' : !idle ? '<div class="mut" style="margin-top:6px">Sprzedasz, gdy pojazd skończy kurs.</div>' : u.r ? '<div class="mut" style="margin-top:6px">Sprzedaż zakończy jego trasę.</div>' : ''}
      ${ui.sellV == u.id && idle && !(u.q > 0) ? `<div class="btns"><button class="btn" style="flex:1;background:var(--bad);border-color:var(--bad);color:#fff" data-a="vSell" data-id="${u.id}">Na pewno: sprzedaj za ${mL(vSellP(u), cu)}</button><button class="btn" data-a="vSellNo" data-id="${u.id}">Nie</button></div>`
        : `<div class="btns"><button class="btn" style="flex:1" data-a="vSell" data-id="${u.id}" ${!idle || u.q > 0 ? 'disabled' : ''}>Sprzedaj pojazd</button></div>`}</div>
  </div>`;  if (ui.sellV == u.id) { const sh = $('modal').querySelector('.sheet'); if (sh) sh.scrollTop = sh.scrollHeight; } // potwierdzenie widoczne
}
function rqHtml(u, ship, k) { // lista zleceń pojazdu + dodawanie kolejnych
  const a = uRq(u); let h = '';
  if (a.length > 1) h += `<div class="rqL"><div class="mut small">📋 Zlecenia po kolei (${a.length}) — pomija te, które teraz nie potrzebują kursu</div>${a.map((t, j) => `<div class="rqI ${t === u.r ? 'on' : ''}"><span class="rqN">${t === u.r ? '▶' : j + 1}</span><span class="grow">${rIc(t)} ${G[t.g] ? G[t.g].n : '?'} · ${esc(stripN(t.pk))} → ${t.auto ? 'najlepszy odbiorca' : esc(stripN(t.dr))}${iqTxt(t) ? `<small>${esc(iqTxt(t))}</small>` : ''}</span><button class="btn s" data-a="rqDel" data-k="${k}" data-id="${u.id}" data-v="${j}" aria-label="Usuń zlecenie">🗑</button></div>`).join('')}</div>`;
  return h + `<div class="rqAdd"><span class="mut small">+ Zlecenie:</span>${[['in', '📥 Przywóz'], ['send', '📤 Wywóz'], ['buy', '🛒 Zakupy']].map(([v, n]) => `<button class="btn s" data-a="dpNew" data-v="${v}" data-id="${u.id}" data-sh="${ship ? 1 : ''}" data-q="1">${n}</button>`).join('')}</div>`;
}
function vCard(u, ship, i) {
  const t = gNow(), k = ship ? 'sf' : 'vf', mv = u.st !== 'idle';
  let s, s2 = '', right = '', bar = '';
  if (mv) {
    const ph = t < u.tD ? 'Załadunek' : t < u.tA ? 'W drodze' : u.job === 'pick' ? 'Odbiór towaru' : 'Rozładunek';
    const dest = u.job === 'pick' ? `po towar: ${stripN(u.pk)}` : stripN(u.dr);
    s = `${ph} · ${LOC[u.from].n} → ${LOC[u.to].n}`;
    s2 = `${dest ? esc(dest) + ' · ' : ''}${u.q ? `${uq(u.q, u.g)} ${G[u.g].n.toLowerCase()}` : u.wg ? `jedzie po: ${G[u.wg].n.toLowerCase()}` : 'pusty'}`;
    right = `<div class="veta">${durTxt(u.t1 - t)}<small>do celu</small></div>`;
    bar = `<div class="bar live"><i style="width:${clamp((t - u.t0) / (u.t1 - u.t0), 0, 1) * 100}%;animation-delay:-${(t % 2200) / 1000}s"></i></div>`;
  } else {
    s = `${u.pend ? 'Rozliczenie z graczem…' : u.wait ? esc(u.wait) : 'Wolny'} · ${LOC[u.at].n}`;
    if (u.q) s2 = `Ładunek: ${uq(u.q, u.g)} ${G[u.g].n.toLowerCase()}`;
  }
  let rt = ''; const gq = !ship && grpOf(u);
  if (gq && (!u.r || u.r.grp !== gq.id)) { const i = slotAt(gq, clockH(S)), nx = grpNext(gq, S);
    rt = `<div class="route grp">👥 ${esc(gq.n)} · ${u.rNext !== undefined ? 'zmieni trasę po bieżącym kursie' : i >= 0 ? 'ustawia trasę…' : `poza godzinami pracy${nx ? ` — rusza o ${hhmm(nx.at)}` : ''}`}<span class="rtb"><button class="btn s" data-a="grpEd" data-id="${gq.id}">Grupa</button></span></div>`; }
  else if (u.r && u.r.grp && gq) { const r = u.r, c = ctRt(S, u), cw = c && G[c.g].w, cd = c ? c.per - ctLeft(c) : 0, x = gq.sch[r.slot];
    const ctl = c ? `<div class="ctNorm ${ctLeft(c) <= 1e-6 ? 'ok' : ''}"><span>📄 Kontrakt ${esc(c.fn)}: <b>${qty(cd * cw)}/${qty(c.per * cw)} t</b> dziś${ctLeft(c) <= 1e-6 ? ' · ✓ norma wykonana' : ''}</span><i style="width:${Math.min(100, cd / c.per * 100)}%"></i></div>` : '';
    rt = `<div class="route grp">👥 ${esc(gq.n)}${x ? ` · ${winTxt(x)}` : ''}${u.rq && u.rq.length > 1 ? ` · zlecenie ${u.rq.indexOf(r) + 1}/${u.rq.length}` : ''}: ${esc(stripN(r.pk))} → ${r.auto ? `najlepszy odbiorca${u.dr && u.dr.k === 'f' ? ` (teraz: ${esc(stripN(u.dr))})` : ''}` : esc(stripN(r.dr))} · ${G[r.g].n} · ${qty(Math.min(uCap(u, ship), (r.want || Infinity) * G[r.g].w))} t${u.rNext !== undefined ? ' · <span class="mut">po kursie zmiana trasy</span>' : ''}${ctl}
      <span class="rtb"><button class="btn s" data-a="grpEd" data-id="${gq.id}">Grupa</button></span></div>`; }
  else if (u.r) { const r = u.r, w = G[r.g].w, cap = Math.max(w * qMin(r.g), Math.min(uCap(u, ship), uCapG(u, ship, r.g) * w)), wt = Math.min(cap, (r.want || Infinity) * w), ed = ui.rtEd === k + u.id, stp = SZT(r.g) ? w : cap > 50 ? 1 : cap > 5 ? .5 : .1, wq = r.iq && S.iq && S.iq[r.iq] ? 'ilość wg zlecenia' : SZT(r.g) ? uq(qI(r.g, wt / w), r.g) : `${qty(wt)} t`;
    const c = ctRt(S, u), cw = c && G[c.g].w, cd = c ? c.per - ctLeft(c) : 0;
    const ctl = c ? `<div class="ctNorm ${ctLeft(c) <= 1e-6 ? 'ok' : ''}"><span>📄 Kontrakt ${esc(c.fn)}: <b>${qty(cd * cw)}/${qty(c.per * cw)} t</b> dziś${ctLeft(c) <= 1e-6 ? ` · ✓ norma wykonana — ${CT_AFTER.find(x => x[0] === (r.after || 'best'))[1].toLowerCase()}` : ''}</span><i style="width:${Math.min(100, cd / c.per * 100)}%"></i></div>` : '';
    rt = `<div class="route">🔁 ${esc(stripN(r.pk))} → ${r.auto ? `najlepszy odbiorca${u.dr && u.dr.k === 'f' ? ` (teraz: ${esc(stripN(u.dr))})` : ''}` : esc(stripN(r.dr))}${c && u.dr && !sameFirm(u.dr, c) && u.q > 0 ? ` <span class="mut">(teraz: ${esc(stripN(u.dr))})</span>` : ''} · ${G[r.g].n} · ${wq}${r.full ? ' · pełny ładunek' : ''}${ctl}
      <span class="rtb">${r.iq && S.iq && S.iq[r.iq] && !ctRt(S, u) ? '' : `<button class="btn s ${ed ? 'on' : ''}" data-a="rtEd" data-k="${k}" data-id="${u.id}">${ed ? 'Gotowe' : 'Ładunek'}</button>`}<button class="btn s" data-a="rtStop" data-k="${k}" data-id="${u.id}">Zakończ trasę</button></span>
      ${ed ? `<div class="rted"><div class="qty"><input type="range" min="${stp}" max="${cap}" step="${stp}" value="${Math.round(wt / stp) * stp}" data-in="rtW" data-k="${k}" data-id="${u.id}" data-g="${r.g}" style="--p:${wt / cap * 100}%"><span class="qv" id="rtWv${k}${u.id}">${wq}</span></div>
        ${c ? `<label class="f" style="margin-top:8px">Po wykonaniu dziennej normy</label><div class="seg3">${CT_AFTER.map(([k2, n]) => `<button class="${(r.after || 'best') === k2 ? 'on' : ''}" data-a="rtAfter" data-k="${k}" data-id="${u.id}" data-v="${k2}">${n}</button>`).join('')}</div>
          <div class="mut small" style="margin:4px 0 6px">${CT_AFTER.find(x => x[0] === (r.after || 'best'))[2]}.${(r.after === 'mag') && !ctMag(S, u, ship, c, r.g) ? ' <span class="neg">Nie masz magazynu z miejscem do 150 km od kontraktu — pojedzie do najlepszego odbiorcy.</span>' : ''}</div>` : ''}
        ${r.pk.k === 'st' ? `<label class="chk"><input type="checkbox" data-in="rtFull" data-k="${k}" data-id="${u.id}" ${r.full ? 'checked' : ''}> Tylko pełny ładunek</label><div class="mut small" style="margin:2px 0 0 32px">${r.full ? 'Bierze dokładnie tyle, ile ustawisz, i czeka, aż tyle będzie w składzie.' : 'Bierze tyle, ile jest; gdy skład pusty — stoi i czeka.'}${r.full && wt > stoRoom(S.L[r.pk.lid], r.g) + 1e-6 ? ` <span class="neg">Składy zmieszczą tylko ${qty(stoRoom(S.L[r.pk.lid], r.g))} t.</span>` : ''}</div>` : ''}</div>` : ''}</div>`; }
  if (u.r && !gq) rt += rqHtml(u, ship, k);
  if (!ship) { const ds = drvsOf(S, u), on = drvOn(S, u);
    rt = `<div class="drvL ${ds.length ? '' : 'none'}">${ds.length ? ds.map(d => `<span class="${on === d ? 'on' : ''}">👤 ${esc(d.n.split(' ')[0])} ${hhmm(d.sh[0])}–${d.sh[1] ? hhmm(d.sh[1]) : '24:00'} · ${mIc(d.m)} ${Math.round(d.m)}%</span>`).join('') : '<span>⚠️ Brak kierowcy — pojazd nie pojedzie</span>'}${ds.length && !on ? (otNow(S, u) ? `<span class="ot">🕐 nadgodziny: ${esc(drvLast(S, u).n.split(' ')[0])}</span>` : '<span class="off">poza zmianą</span>') : ''}${ds.length ? `<button class="btn s" data-a="drvEd" data-id="${u.id}">👤 Kierowcy</button>` : drvFree(S).some(d => katOk(d, u)) ? `<button class="btn s p" data-a="drvPick" data-id="${u.id}">👤 Przypisz</button>` : `<button class="btn s" data-a="drvEd" data-id="${u.id}">👤 Zatrudnij</button>`}</div>` + rt; }
  const acts = !mv && !u.pend && !u.r ? `<div class="vacts">${u.q ? `<button class="btn s p" data-a="dpVehLoad" data-id="${u.id}" data-sh="${ship ? 1 : ''}">Zawieź ładunek</button>`
    : `<button class="btn s p" data-a="dpNew" data-v="send" data-id="${u.id}" data-sh="${ship ? 1 : ''}">Wyślij</button><button class="btn s b" data-a="dpNew" data-v="buy" data-id="${u.id}" data-sh="${ship ? 1 : ''}">Zakupy</button>`}${ship ? '' : `<button class="btn s" data-a="vUpS" data-id="${u.id}">⚙ Ulepsz / sprzedaj</button>`}</div>`
    : ship ? '' : `<div class="vacts"><button class="btn s" data-a="vUpS" data-id="${u.id}">⚙ Ulepsz / sprzedaj</button></div>`;
  return `<div class="vcard ${mv ? 'mv' : ''}" style="--i:${i}"><button class="vic" data-a="vFocus" data-k="${k}" data-id="${u.id}" aria-label="Pokaż na mapie">${uIc(u, ship)}</button>
    <div class="vn">${uName(u, ship)} <span class="vcap">${capTxt(u, ship)}${!ship && vLv(u) > 1 ? ` · poz. ${vLv(u)}` : ''}</span></div>${right || '<span></span>'}<div class="vs">${s}${s2 ? `<br>${s2}` : ''}</div>${bar}${acts}${rt ? `<div style="grid-column:2/4">${rt}</div>` : ''}</div>`;
}
function portDests(at) {
  const k = 'p' + at;
  if (!NEAR[k]) NEAR[k] = LOCS.filter(l => l.port && l.id !== at).map(l => [l.id, km(at, l.id)]).sort((x, y) => x[1] - y[1]).slice(0, 25).map(x => x[0]);
  const own = Object.keys(S.L).filter(id => id !== at && LOC[id].port && S.L[id].port);
  return [...new Set([at, ...own, ...NEAR[k]])];
}
const NEAR = {};
function vehDests(at) { // Twoje miejscowości na tym samym lądzie + 25 najbliższych
  const a = LOC[at];
  if (!NEAR[at]) NEAR[at] = BYC[a.c].filter(l => l.ld === a.ld && l.id !== at).map(l => [l.id, km(at, l.id)]).sort((x, y) => x[1] - y[1]).slice(0, 25).map(x => x[0]);
  const own = Object.keys(S.L).filter(id => id !== at && LOC[id].ld === a.ld).sort((x, y) => km(at, x) - km(at, y));
  return [...new Set([...own, ...NEAR[at]])];
}
const dOpen = (k, def) => { const o = ui.open || (ui.open = {}); if (o[k] === undefined) o[k] = def; return o[k]; };
document.addEventListener('toggle', e => { const t = e.target; if (t.dataset && t.dataset.k && (t.classList.contains('more') || t.classList.contains('vgrp'))) (ui.open || (ui.open = {}))[t.dataset.k] = t.open; }, true);
// ----- nowy interfejs: Transport — krótkie wiersze pojazdów, okno szczegółów, zakładka Zlecenia -----
function vWarn(u, ship) { // krótko: co blokuje pojazd
  if (!ship && !drvsOf(S, u).length) return 'brak kierowcy';
  if (u.st === 'idle' && !(u.q > 0)) { const r = u.r; if (r && G[r.g] && noCarry(u, ship, r.g)) return noCarry(u, ship, r.g); if (u.wait && /brak pieniędzy|🚫/.test(u.wait)) return u.wait.replace(/^🚫 /, ''); }
  return ''; }
function vCat(u, ship) { if (vWarn(u, ship)) return 'warn'; if (u.st !== 'idle') return 'mv'; return u.r || (!ship && grpOf(u)) ? 'wait' : 'free'; }
function vRow(u, ship) {
  const t = gNow(), mv = u.st !== 'idle', gq = !ship && grpOf(u), w = vWarn(u, ship), n = uRq(u).length; let st, sub = '', eta = '', bar = '';
  if (mv) { const ph = t < u.tD ? 'Załadunek' : t < u.tA ? (u.job === 'pick' ? 'Jedzie po towar' : u.job === 'home' ? 'Wraca do garażu' : 'Wiezie') : u.job === 'pick' ? 'Odbiera towar' : 'Rozładunek';
    st = `${ph} → ${LOC[u.to].n}`; sub = u.q ? `${uq(u.q, u.g)} ${G[u.g].n.toLowerCase()}` : u.wg && G[u.wg] ? `po: ${G[u.wg].n.toLowerCase()}` : '';
    eta = durTxt(Math.max(0, u.t1 - t)); bar = `<span class="vB"><i style="width:${clamp((t - u.t0) / Math.max(1, u.t1 - u.t0), 0, 1) * 100}%"></i></span>`; }
  else { st = u.pend ? 'Rozliczenie z graczem…' : w ? '' : u.wait ? u.wait.replace(/^[^\wąćęłńóśźżĄĆĘŁŃÓŚŹŻ]+/, '') : u.r ? 'Czeka' : 'Wolny — wyślij go w kurs'; sub = LOC[u.at].n; }
  const tag = gq ? `👥 ${gq.n}` : n > 1 ? `📋 ${n} ${pl(n, 'zlecenie', 'zlecenia', 'zleceń')}` : u.r ? `🔁 ${G[u.r.g] ? G[u.r.g].n : ''}` : '';
  return `<button class="vRow ${mv ? 'mv' : ''} ${w ? 'bad' : ''}" data-a="vOpen" data-k="${ship ? 'sf' : 'vf'}" data-id="${u.id}"><span class="vI">${uIc(u, ship)}</span>
    <span class="vT"><span class="vN"><b>${esc(uName(u, ship).replace(/ z naczepą| z przyczepą| \(.*?\)/g, ''))}</b>${tag ? `<em>${esc(tag)}</em>` : ''}</span>
    <small>${w ? `<span class="neg">⚠ ${esc(w)}</span>` : esc(st)}${sub ? ` · ${esc(sub)}` : ''}</small>${bar}</span><span class="vE">${eta ? `<b>${eta}</b>` : ''}<i>›</i></span></button>`; }
function vSheetHtml() { const [k, id] = ui.vsh || [], ship = k === 'sf', u = (ship ? S.ships : S.veh).find(x => x.id == id); if (!u) return '';
  return `<div class="sheet vshS"><div class="row" style="margin-bottom:8px"><span class="grow mut small">${ship ? 'Statek' : 'Pojazd'} · dotknij ikony, żeby pokazać na mapie</span><button class="btn s" data-a="close">Zamknij</button></div>${vCard(u, ship, 0)}</div>`; }
function vSheet(k, id) { ui.vsh = [k, id]; const m = $('modal'); m.hidden = false; ui.vshH = vSheetHtml(); m.innerHTML = ui.vshH; if (!ui.vshH) { m.hidden = true; ui.vsh = null; } }
function vLog2() { // lista pojazdów: filtry, sekcje wg stanu, grupy w skrócie
  const all = allU(), hm = [...new Set(all.map(([u, sh]) => sh ? '~sh' : u.home))], gsel = hm.includes(ui.vgar) ? ui.vgar : '', F = ui.vflt || '';
  const vis = all.filter(([u, sh]) => !gsel || (gsel === '~sh' ? sh : !sh && u.home === gsel)), cnt = c => vis.filter(([u, sh]) => vCat(u, sh) === c).length;
  let h = `<div class="vSum">${[['', 'Wszystkie', vis.length], ['warn', '⚠ Uwaga', cnt('warn')], ['mv', 'W trasie', cnt('mv')], ['wait', 'Czekają', cnt('wait')], ['free', 'Wolne', cnt('free')]].filter(([c, , n]) => !c || n || F === c)
    .map(([c, t, n]) => `<button class="${F === c ? 'on' : ''} ${c}" data-a="vflt" data-v="${c}"><b>${n}</b><span>${t}</span></button>`).join('')}</div>`;
  if (hm.length > 1) h += `<div class="chips vGar"><button class="${!gsel ? 'on' : ''}" data-a="vgar" data-v="">Wszystkie garaże</button>${hm.map(x => `<button class="${gsel === x ? 'on' : ''}" data-a="vgar" data-v="${x}">${x === '~sh' ? '🚢 Statki' : `🅿️ ${esc(LOC[x] ? LOC[x].n : '?')}`}</button>`).join('')}</div>`;
  h += `<div class="fab q4"><button class="btn p" data-a="dpNew" data-v="send">🚚 Kurs</button><button class="btn" data-a="dpNew" data-v="in">📥 Przywóz</button><button class="btn b" data-a="dpNew" data-v="buy">🛒 Zakupy</button><button class="btn" data-a="imOpen">🌍 Import</button></div>`;
  if (!all.length) h += `<div class="card"><b>Nie masz jeszcze pojazdów</b><div class="mut small" style="margin-top:4px">Kup pierwszy pojazd niżej, w „Garaże i nowe pojazdy”.</div></div>`;
  const SEC = [['warn', '⚠ Wymagają uwagi'], ['mv', 'W trasie'], ['wait', 'Czekają na kurs'], ['free', 'Wolne']];
  for (const [c, t] of SEC) { if (F && F !== c) continue; const vs = vis.filter(([u, sh]) => vCat(u, sh) === c); if (!vs.length) continue;
    vs.sort((a, b) => c === 'mv' ? (a[0].t1 || 0) - (b[0].t1 || 0) : a[0].id - b[0].id);
    h += `<div class="vSec ${c}"><div class="vSecH">${t}<span>${vs.length}</span></div>${vs.map(([u, sh]) => vRow(u, sh)).join('')}</div>`; }
  if (S.veh.length) h += vGroups();
  h += vImports();
  return h; }
function zlAll() { // wszystkie zlecenia: pojazdów (poza grupami) i okien grup
  const A = [];
  for (const [u, sh] of allU()) { if (!sh && grpOf(u)) continue; uRq(u).forEach((t, j) => A.push({ t, u, sh, j })); }
  for (const gr of S.vg || []) gr.sch.forEach((x, i) => slotRq(x).forEach((t, j) => A.push({ t, gr, i, j })));
  return A.filter(z => z.t && z.t.pk && G[z.t.g]); }
function zlState(z) { // stan zlecenia: pasek zapasu, pilność, opis
  const t = z.t, Q = t.iq && S.iq && S.iq[t.iq];
  if (!Q) return { u: .7, bar: null, lab: t.dr && t.dr.k === 'st' ? 'trasa w kółko' : t.auto ? 'wywóz do najlepszego odbiorcy' : 'trasa w kółko', cls: '' };
  if (Q.m === 'tot') { const f = Q.x > 0 ? Q.done / Q.x : 0; return { u: .5, bar: f, lab: `przywiezione ${uq(Q.done, Q.g)} z ${uq(Q.x, Q.g)}`, cls: 'tot' }; }
  const nh = needH(Q.lid, Q.g), have = stockAt(S, Q.lid, Q.g, rqSkip(t, Q.lid)), X = Q.m === 'need' ? nh * needHrs(Q, t) : Q.x, ug = rqUrg(S, t, z.u);
  if (Q.m === 'need' && !(nh > 1e-9)) return { u: 1.5, bar: null, lab: `zakłady w ${LOC[Q.lid].n} teraz tego nie biorą · jest ${uq(have, Q.g)}`, cls: 'ok' };
  return { u: ug, bar: X > 1e-9 ? clamp(have / X, 0, 1) : 1, lab: `${uq(have, Q.g)} z ${uq(X, Q.g)}${nh > 1e-9 ? ` · starczy na ${durTxt(have / nh * 36e5)}` : ''}`, cls: ug < .25 ? 'hot' : ug < .5 ? 'warm' : 'ok' }; }
const ZLM = { tot: 'Razem', fix: 'Stała ilość', keep: 'Zapas', need: 'Pod zapotrzebowanie' };
function zlCard(z) {
  const t = z.t, Q = t.iq && S.iq && S.iq[t.iq], st = zlState(z), who = z.gr ? `👥 ${esc(z.gr.n)}${z.gr.sch.length > 1 ? ` · okno ${z.i + 1} (${winTxt(z.gr.sch[z.i])})` : ''}` : `${uIc(z.u, z.sh)} ${esc(uName(z.u, z.sh))}`;
  const vs = z.gr ? z.gr.vs.map(id => S.veh.find(v => v.id === id)).filter(Boolean) : [z.u], now = vs.filter(v => v.r && (t.iq ? v.r.iq === t.iq : v.r === t) && v.st !== 'idle');
  const open = z.gr ? `data-a="grpEd" data-id="${z.gr.id}"` : `data-a="vOpen" data-k="${z.sh ? 'sf' : 'vf'}" data-id="${z.u.id}"`;
  const del = z.gr ? `data-a="grpRqDel" data-id="${z.gr.id}" data-i="${z.i}" data-v="${z.j}"` : `data-a="rqDel" data-k="${z.sh ? 'sf' : 'vf'}" data-id="${z.u.id}" data-v="${z.j}"`;
  return `<div class="zlC ${st.cls}"><button class="zlM" ${open}><span class="zlI">${rIc(t)}</span><span class="grow"><b>${G[t.g].n}</b> <span class="mut">${Q ? ZLM[Q.m] || '' : ''}</span>
      <small>${esc(stripN(t.pk))} → ${t.auto ? 'najlepszy odbiorca' : esc(stripN(t.dr))}</small>
      ${st.bar != null ? `<span class="zlB"><i style="width:${st.bar * 100}%"></i></span>` : ''}<small class="zlL">${st.cls === 'hot' ? '<b class="neg">pilne</b> · ' : st.cls === 'warm' ? '<b class="warnT">niedługo</b> · ' : ''}${esc(st.lab)}</small>
      <small>${who}${now.length ? ` · <span class="pos">${now.map(v => `${z.gr ? esc(uName(v, false).replace(/ z naczepą| z przyczepą| \(.*?\)/g, '')) + ' ' : ''}${v.q ? `wiezie ${uq(v.q, v.g)}` : 'jedzie'} (${durTxt(Math.max(0, v.t1 - gNow()))})`).join(', ')}</span>` : ''}</small></span></button>
    <button class="btn s zlD" ${del} aria-label="Usuń zlecenie">🗑</button></div>`; }
function vZlec() {
  const A = zlAll().map(z => ({ ...z, s: zlState(z) })).sort((a, b) => a.s.u - b.s.u);
  let h = `<div class="zlTop"><div class="grow"><b>${A.length ? `${A.length} ${pl(A.length, 'zlecenie', 'zlecenia', 'zleceń')}` : 'Zlecenia'}</b><small>Stałe przywozy i wywozy — pojazdy robią je same, najpierw najpilniejsze</small></div><button class="btn p" data-a="zlNew">+ Nowe</button></div>`;
  if (!A.length) return h + `<div class="card mut">Nie masz jeszcze zleceń. Dodaj przywóz surowców do zakładu albo wywóz wyrobów — pojazd albo grupa będzie je robić w kółko.</div>`;
  const hot = A.filter(z => z.s.cls === 'hot' || z.s.cls === 'warm'), rest = A.filter(z => !hot.includes(z));
  if (hot.length) h += `<div class="vSecH">Brakuje albo zaraz zabraknie<span>${hot.length}</span></div>` + hot.map(zlCard).join('');
  if (rest.length) h += `<div class="vSecH">${hot.length ? 'Reszta' : 'Wszystkie'}<span>${rest.length}</span></div>` + rest.map(zlCard).join('');
  return h; }
function zlNewSheet() { // nowe zlecenie: rodzaj i kto ma wozić
  const T = ui.zlT || 'in', m = $('modal'); m.hidden = false;
  const gs = (S.vg || []).filter(g => g.vs.length), vs = allU().filter(([u, sh]) => sh || !grpOf(u));
  m.innerHTML = `<div class="sheet"><div class="row"><b class="grow" style="font-size:18px">📋 Nowe zlecenie</b><button class="btn s" data-a="close">Zamknij</button></div>
    <label class="f">Co robić?</label><div class="seg3">${[['in', '📥 Przywóz', 'do Twojego magazynu'], ['send', '📤 Wywóz', 'Twój towar do odbiorcy'], ['buy', '🛒 Zakupy', 'kup i przywieź']].map(([v, n]) => `<button class="${T === v ? 'on' : ''}" data-a="zlT" data-v="${v}">${n}</button>`).join('')}</div>
    <label class="f" style="margin-top:12px">Kto ma wozić?</label>
    ${gs.length ? `<div class="mut small" style="margin:0 0 4px">Grupy — zlecenie dostają wszystkie pojazdy grupy</div>${gs.map(g => g.sch.map((x, i) => `<button class="zlW" data-a="grpRt" data-id="${g.id}" data-i="${i}" data-v="${T}" data-q="${x.r ? 1 : ''}"><span>👥</span><span class="grow"><b>${esc(g.n)}</b><small>${g.vs.length} ${pl(g.vs.length, 'pojazd', 'pojazdy', 'pojazdów')}${g.sch.length > 1 ? ` · okno ${i + 1}: ${winTxt(x)}` : ''} · ${slotRq(x).length} ${pl(slotRq(x).length, 'zlecenie', 'zlecenia', 'zleceń')}</small></span><i>›</i></button>`).join('')).join('')}` : ''}
    ${vs.length ? `<div class="mut small" style="margin:8px 0 4px">Pojedyncze pojazdy${gs.length ? ' (bez tych w grupach)' : ''}</div>${vs.map(([u, sh]) => `<button class="zlW" data-a="dpNew" data-v="${T}" data-id="${u.id}" data-sh="${sh ? 1 : ''}" data-q="${uRq(u).length ? 1 : ''}" data-rt="1"><span>${uIc(u, sh)}</span><span class="grow"><b>${esc(uName(u, sh))}</b><small>${capTxt(u, sh)} · ${esc(LOC[u.home || u.at] ? LOC[u.home || u.at].n : '')} · ${uRq(u).length ? `${uRq(u).length} ${pl(uRq(u).length, 'zlecenie', 'zlecenia', 'zleceń')}` : 'bez zleceń'}</small></span><i>›</i></button>`).join('')}` : '<div class="mut small">Nie masz pojazdów.</div>'}</div>`; }
function vLogistyka() {
  if (ui.dp) return vDispatch();
  ui.dpAnim = null;
  const noDn = S.veh.filter(u => !drvsOf(S, u).length).length, nApp = (S.jobs || []).filter(a => a.st === 'on').reduce((a, j) => a + (j.apps || []).length, 0);
  const lseg = v2() ? `<div class="seg3 q3"><button class="${!['drv', 'zl'].includes(ui.lsub) ? 'on' : ''}" data-a="lsub" data-v="veh">🚚 Pojazdy</button><button class="${ui.lsub === 'zl' ? 'on' : ''}" data-a="lsub" data-v="zl">📋 Zlecenia</button><button class="${ui.lsub === 'drv' ? 'on' : ''}" data-a="lsub" data-v="drv">👥 Kierowcy${noDn ? ` ⚠️${noDn}` : nApp ? ` 📨${nApp}` : ''}</button></div>`
    : `<div class="seg3 q2"><button class="${ui.lsub !== 'drv' ? 'on' : ''}" data-a="lsub" data-v="veh">🚚 Pojazdy</button><button class="${ui.lsub === 'drv' ? 'on' : ''}" data-a="lsub" data-v="drv">👥 Kierowcy${noDn ? ` ⚠️ ${noDn}` : nApp ? ` 📨 ${nApp}` : ''}</button></div>`;
  if (ui.lsub === 'drv') return lseg + vDrivers();
  if (ui.lsub === 'zl' && v2()) return lseg + vZlec();
  const all = allU(), mv = all.filter(([u]) => u.st !== 'idle').length, nr = all.filter(([u]) => u.r).length;
  let h = '';
  if (v2()) h = lseg + vLog2(); else {
  h = lseg + `<div class="fstat"><div class="live"><b>${mv}</b><span>w trasie</span></div><div><b>${all.length - mv}</b><span>wolne</span></div><div><b>${nr}</b><span>trasy w kółko</span></div></div>`;
  h += `<div class="fab"><button class="btn p" data-a="dpNew" data-v="send">🚚 Wyślij</button><button class="btn" data-a="dpNew" data-v="in">📥 Przywóz</button><button class="btn b" data-a="dpNew" data-v="buy">🛒 Zakupy</button></div>`;
  h += vImports();
  if (S.veh.length) h += vGroups();
  if (!all.length) h += `<div class="card"><b>Nie masz jeszcze pojazdów</b><div class="mut small" style="margin-top:4px">Pojazdy wożą towar do firm, kupują surowce i jeżdżą po prawdziwych drogach. Kup pierwszy dostawczak w garażu poniżej.</div></div>`;
  const homes = [...new Set(S.veh.map(u => u.home))].sort((a, b) => (LOC[a] ? LOC[a].n : '').localeCompare(LOC[b] ? LOC[b].n : '', 'pl'));
  let vi = 0;
  for (const hm of homes) { // pojazdy pogrupowane wg garażu
    const vs = S.veh.filter(u => u.home === hm), mvn = vs.filter(u => u.st !== 'idle').length, cap = garCap(S, hm);
    h += `<details class="vgrp" data-k="vg${hm}" ${dOpen('vg' + hm, true) ? 'open' : ''}><summary><span class="gi">🅿️</span><span class="grow"><b>Garaż ${esc(LOC[hm] ? LOC[hm].n : '?')}</b><small>${cap ? `${vs.length}/${cap} miejsc` : 'bez garażu'} · ${mvn} w trasie</small></span></summary>
      ${vs.map(u => vCard(u, false, vi++)).join('')}</details>`;
  }
  if (S.ships.length) h += `<details class="vgrp" data-k="vgships" ${dOpen('vgships', true) ? 'open' : ''}><summary><span class="gi">🚢</span><span class="grow"><b>Statki</b><small>${S.ships.length} · ${S.ships.filter(u => u.st !== 'idle').length} w rejsie</small></span></summary>
      ${S.ships.map(u => vCard(u, true, vi++)).join('')}</details>`; }
  // --- garaże i pojazdy ---
  const gars = Object.keys(S.L).filter(l => S.L[l].gar);
  h += `<details class="more" data-k="gar" ${dOpen('gar', !S.veh.length) ? 'open' : ''}><summary>Garaże i nowe pojazdy${gars.length ? ` · ${gars.length}` : ''}</summary><div>`;
  if (!gars.length) h += `<div class="mut small">Nie masz garażu. Kup działkę w zakładce Budowa i postaw na niej garaż (mała — dostawczaki, średnia — ciężarówki, duża — TIR-y).</div>`;
  else {
    if (!gars.includes(ui.garAt)) ui.garAt = gars[0];
    if (!VEH[ui.vehK]) ui.vehK = 'van';
    const vk = VEH[ui.vehK], full = garUsed(S, ui.garAt) >= garCap(S, ui.garAt), gc = garCls(S, ui.garAt), big = VCLS[ui.vehK] > gc;
    h += `<label class="f">Garaż</label><div class="chips">${gars.map(l => `<button class="${l === ui.garAt ? 'on' : ''}" data-a="garSel" data-v="${l}">${esc(LOC[l].n)} <small>${garUsed(S, l)}/${garCap(S, l)}</small></button>`).join('')}</div>`;
    h += plots(S.L[ui.garAt]).filter(p => p.g).map(p => `<div class="gcard"><div class="row"><span class="grow"><b>🅿️ Garaż poz. ${p.g}</b> <span class="mut small">${PSZ[p.sz].n.toLowerCase()} działka · do ${['dostawczaków', 'ciężarówek', 'TIR-ów'][p.sz]} · ${p.g * GSLOT[p.sz]} miejsc</span></span></div>
      <div class="lvbar"><i style="width:${p.g / GARMAX * 100}%"></i></div>
      <div class="row"><span class="grow mut small">Każdy poziom: +${GSLOT[p.sz]} miejsca (maks. poz. ${GARMAX})</span>${p.g >= GARMAX ? '<span class="mut small">maks. poziom</span>' : `<button class="btn s g" data-a="garUp" data-l="${ui.garAt}" data-p="${p.id}" ${!canL(ui.garAt, garUpP(p)) ? 'disabled' : ''}>Ulepsz — ${mL(garUpP(p), ui.garAt)}</button>`}</div></div>`).join('');
    h += `
      <div class="vpick">${Object.entries(VEH).map(([k, v]) => `<button class="${k === ui.vehK ? 'on' : ''}" data-a="vehSel" data-v="${k}"><b>${VIC[k]} ${v.n}${VCLS[k] > gc ? ' 🔒' : ''}</b><small>${v.sl ? `${v.sl} aut — tylko pojazdy` : `${String(v.cap).replace('.', ',')} t`} · ${v.spd} km/h · ${mL(v.cost, ui.garAt)}</small></button>`).join('')}</div>
      <div class="btns"><button class="btn p" data-a="veh" ${!canL(ui.garAt, vk.cost) || full || big ? 'disabled' : ''}>${big ? `Wymaga garażu na ${['małej', 'średniej', 'dużej'][VCLS[ui.vehK]]} działce` : full ? 'Garaż pełny — ulepsz go wyżej' : `Kup: ${vk.n} — ${mL(vk.cost, ui.garAt)}`}</button></div>`;
  }
  h += `</div></details>`;
  // --- porty i statki ---
  const coast = Object.keys(S.L).map(id => LOC[id]).filter(l => l.port), ports = Object.keys(S.L).filter(l => S.L[l].port);
  h += `<details class="more" data-k="port" ${dOpen('port', false) ? 'open' : ''}><summary>Porty i statki · ${ports.length} / ${S.ships.length}</summary><div>`;
  h += coast.map(l => { const L = S.L[l.id];
    return `<div class="row" style="padding:6px 0"><div class="grow">${esc(l.n)} <span class="mut small">${CN[l.c].n}</span></div>${L && L.port ? '<span class="pos small">Port czynny</span>' :
      `<button class="btn s p" data-a="port" data-l="${l.id}" ${!canL(l.id, PORT_COST) ? 'disabled' : ''}>Zbuduj port — ${mL(PORT_COST, l.id)}</button>`}</div>`; }).join('') ||
      '<div class="mut small">Port zbudujesz w miejscowości nad morzem (oznaczonej „Wybrzeże” w Budowie), w której masz zakład lub magazyn.</div>';
  if (ports.length) {
    if (!ports.includes(ui.shipAt)) ui.shipAt = ports[0];
    h += `<label class="f">Port</label><div class="chips">${ports.map(l => `<button class="${l === ui.shipAt ? 'on' : ''}" data-a="shipSel" data-v="${l}">${esc(LOC[l].n)}</button>`).join('')}</div>
      <div class="mut small">Ładowność ${SHIP_CAP.toLocaleString('pl-PL')} t. Statek pływa do dowolnego portu: sprzedaje tam albo rozładowuje do Twojego magazynu.</div>
      <div class="btns"><button class="btn p" data-a="ship" ${!canL(ui.shipAt, SHIP_COST) ? 'disabled' : ''}>Kup statek — ${mL(SHIP_COST, ui.shipAt)}</button></div>`;
  }
  return h + `</div></details>`;
}

// ===== GIEŁDA GRACZY =====
function vGielda() {
  const me = USER && USER.uid, gf = ui.gg || '', hqs = Object.keys(S.L);
  const dist = lid => hqs.length ? Math.min(...hqs.map(h => km(h, lid))) : 0;
  let h = '';
  if (!me || !DB) return h + `<div class="card">Handel z innymi graczami działa po zalogowaniu (konto online). W ustawieniach możesz założyć konto — gra gościa przeniesie się na nie.</div>`;
  h += `<div class="card"><label class="f">Towar</label><select data-in="gg"><option value="">Wszystkie</option>${goodsOpts(gf)}</select>
    <div class="mut small" style="margin-top:6px">Oferty sprzedaży odbierasz własnym pojazdem (płacisz przy odbiorze). Zlecenia skupu realizujesz, dowożąc towar do zakładu gracza.</div></div>`;
  if (AUC.length || BZ.length) h += `<div class="card hint row"><span class="grow small">🏷️ Pojazdy, działki i licytacje komornicze (${AUC.length + BZ.length}) są w zakładce <b>Ogłoszenia</b>.</span><button class="btn s" data-a="toBz">Otwórz</button></div>`;
  const offs = OFF.filter(o => o.uid !== me && o.left > 1e-6 && G[o.g] && LOC[o.lid] && (!gf || o.g === gf)).sort((a, b) => dist(a.lid) - dist(b.lid)).slice(0, 40);
  h += `<h2>Sprzedają (${offs.length})</h2>` + (offs.map(o => `<div class="card offer"><div class="row"><div class="grow"><b>${G[o.g].n}</b> · ${uq(o.left, o.g)}
      <div class="mut small">👤 ${esc(clean(o.name || '?'))} · ${flag(LOC[o.lid].cc)} ${esc(LOC[o.lid].n)} · ${kmTxt(dist(o.lid))} od Ciebie</div></div>
      <div class="n"><b>${mL(o.price, o.lid)}</b><div class="mut small">/${G[o.g].u}</div></div></div>
      <div class="btns"><button class="btn s p" data-a="offGet" data-id="${o.id}">🚚 Odbierz i kup</button></div></div>`).join('') || '<div class="card mut small">Brak ofert.</div>');
  const ords = ORD.filter(o => o.uid !== me && o.left > 1e-6 && G[o.g] && LOC[o.lid] && (!gf || o.g === gf)).sort((a, b) => dist(a.lid) - dist(b.lid)).slice(0, 40);
  h += `<h2>Kupują (${ords.length})</h2>` + (ords.map(o => `<div class="card offer"><div class="row"><div class="grow"><b>${G[o.g].n}</b> · chce ${uq(o.left, o.g)}
      <div class="mut small">👤 ${esc(clean(o.name || '?'))} · ${bName(o.bt)} · ${flag(LOC[o.lid].cc)} ${esc(LOC[o.lid].n)} · ${kmTxt(dist(o.lid))} od Ciebie</div></div>
      <div class="n"><b>${mL(o.price, o.lid)}</b><div class="mut small">/${G[o.g].u}</div></div></div>
      <div class="btns"><button class="btn s g" data-a="ordFill" data-id="${o.id}">🚚 Dostarcz</button></div></div>`).join('') || '<div class="card mut small">Brak zleceń skupu.</div>');
  const mo = OFF.filter(o => o.uid === me), mz = ORD.filter(o => o.uid === me);
  h += `<h2>Moje oferty i zlecenia</h2><div class="card">${[...mo.map(o => `<div class="ctr"><div class="grow">📤 Sprzedaję <b>${G[o.g].n}</b> · ${uq(o.left, o.g)} · ${mL(o.price, o.lid)}/${G[o.g].u}<div class="mut small">${esc(LOC[o.lid].n)}</div></div><button class="btn s" data-a="offDel" data-id="${o.id}">Zdejmij</button></div>`),
    ...mz.map(o => `<div class="ctr"><div class="grow">📥 Kupuję <b>${G[o.g].n}</b> · zostało ${uq(o.left, o.g)} · ${mL(o.price, o.lid)}/${G[o.g].u}<div class="mut small">${bName(o.bt)} · ${esc(LOC[o.lid].n)}</div></div><button class="btn s" data-a="ordDel" data-id="${o.id}" data-l="${o.lid}" data-b="${o.bid}">Anuluj</button></div>`)].join('') || '<span class="mut small">Nic nie wystawiono. Zlecenie skupu wystawisz przy zakładzie w Budowie („👤 Skup od graczy”).</span>'}</div>`;
  // wystaw ofertę sprzedaży
  const og = ui.og || (ui.og = {}), locs = Object.keys(S.L).filter(id => stores(S.L[id]).some(st => Object.values(st.inv).some(v => v > 1e-3)));
  if (!locs.includes(og.lid)) og.lid = locs[0];
  h += `<h2>Wystaw ofertę sprzedaży</h2><div class="card">`;
  if (!og.lid) h += `<span class="mut small">Nie masz towaru w składach.</span>`;
  else {
    const ss = stores(S.L[og.lid]).filter(st => Object.values(st.inv).some(v => v > 1e-3)); if (!ss.some(x => x.id === og.sid)) og.sid = ss[0].id;
    const st = ss.find(x => x.id === og.sid), gs = Object.keys(st.inv).filter(g => st.inv[g] > 1e-3); if (!gs.includes(og.g)) og.g = gs[0];
    const c = curOf(og.lid), base = lBase(S, og.lid, og.g);
    h += `<div class="grid2"><div><label class="f">Miejscowość</label><select data-in="og" data-k="lid">${locs.map(id => `<option value="${id}" ${id === og.lid ? 'selected' : ''}>${LOC[id].n}</option>`).join('')}</select></div>
      <div><label class="f">Skład</label><select data-in="og" data-k="sid">${ss.map(x => `<option value="${x.id}" ${x.id === og.sid ? 'selected' : ''}>${esc(x.n)}</option>`).join('')}</select></div></div>
      <label class="f">Towar</label><select data-in="og" data-k="g">${gs.map(g => `<option value="${g}" ${g === og.g ? 'selected' : ''}>${G[g].n} — ${uq(st.inv[g], g)}</option>`).join('')}</select>
      <div class="grid2"><div><label class="f">Ilość (${G[og.g].u})</label><input id="ogQ" type="number" inputmode="decimal" step="any" value="${fl(st.inv[og.g])}"></div>
      <div><label class="f">Cena (${c}/${G[og.g].u})</label><input id="ogP" type="number" inputmode="decimal" step="any" value="${Math.round(base * rate(c) * 100) / 100}"></div></div>
      <div class="mut small">Rynkowo w ${esc(LOC[og.lid].n)} ok. ${mL(base, og.lid)}/${G[og.g].u}. Towar zostaje zablokowany w ofercie, zdjęcie oferty go zwraca.</div>
      <div class="btns"><button class="btn p" data-a="offNew">Wystaw ofertę</button></div>`;
  }
  return h + `</div>`;
}
function vRanking() {
  const r = ranking(), day = Math.floor((S.hour % SEASON_H) / 24) + 1;
  let h = `<h2>Sezon ${S.season} · dzień ${day}/30 · nagrody: ${SEASON_PP.slice(0, 3).join(' / ')} pkt za podium</h2>
    <div class="card"><table><thead><tr><th>#</th><th>Firma</th><th class="n">Wartość</th></tr></thead><tbody>
    ${r.map((x, i) => `<tr class="${x.me ? 'me' : ''}"><td>${i + 1}</td><td>${esc(x.n)}</td><td class="n">${mH(x.w)}</td></tr>`).join('')}
    </tbody></table></div>`;
  if (S.lastSeason) h += `<div class="card mut">Poprzedni sezon (${S.lastSeason.season}): miejsce ${S.lastSeason.pos}, +${S.lastSeason.pp} pkt prestiżu.</div>`;
  h += `<h2>Prestiż: ${S.pp} pkt do wydania</h2>`;
  for (const [k, p] of Object.entries(PERKS)) {
    const l = S.perk[k], cost = l + 1, max = l >= 10;
    h += `<div class="card"><div class="row"><div class="grow"><b>${p.n}</b> <span class="mut">poz. ${l}/10</span><div class="flow">${p.d}</div></div>
      <button class="btn s p" data-a="perk" data-k="${k}" ${max || S.pp < cost ? 'disabled' : ''}>${max ? 'MAX' : cost + ' pkt'}</button></div></div>`;
  }
  return h;
}

// ===== NOWY INTERFEJS (beta): Pulpit + 5 zakładek, kolor sekcji, jasny/ciemny jak telefon =====
const NAV2 = [
  ['pulpit', 'Pulpit', '<path d="M3 3h8v10H3V3Zm10 0h8v6h-8V3ZM3 15h8v6H3v-6Zm10-4h8v10h-8V11Z"/>'],
  ['budowa', 'Produkcja', '<path d="M2 21V10l5-3v3l5-3v3l5-3v4h5v10H2Zm4-3h3v-3H6v3Zm5 0h3v-3h-3v3Zm5 0h3v-3h-3v3Z"/>'],
  ['logistyka', 'Transport', '<path d="M1 6h13v9H1V6Zm13 3h4l4 4v2h-8V9ZM5 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm13 0a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z"/>'],
  ['magazyn', 'Handel', '<path d="M4 4h16l-1.6 8.2a2 2 0 0 1-2 1.6H8.2L7.6 16H19v2H5l1.7-8.6L5.3 6H4V4Zm5 16.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Zm10 0a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Z"/>'],
  ['wiecej', 'Więcej', '<path d="M5 10.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3Zm7 0a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3Zm7 0a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3Z"/>'],
];
const SEC2 = { pulpit: 'd', budowa: 'p', logistyka: 't', magazyn: 'h', gielda: 'h', bazar: 'h', zysk: 'h', firma: 'm', ranking: 'm', wiecej: 'm' };
const NAVT2 = t => ({ gielda: 'magazyn', bazar: 'magazyn', zysk: 'magazyn', firma: 'wiecej', ranking: 'wiecej' })[t] || t;
const v2 = () => document.body.classList.contains('v2');
let UI2 = (() => { try { return localStorage.getItem('xyx_ui2') === '1'; } catch (e) { return false; } })();
let SCH = (() => { try { return localStorage.getItem('xyx_sch') || 'auto'; } catch (e) { return 'auto'; } })();
const MQD = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : null;
const schDark = () => SCH === 'dark' || (SCH === 'auto' && !!(MQD && MQD.matches));
const mapSt = () => v2() ? (schDark() ? 'caros' : 'liberty') : S && MSTYLES[S.mapStyle] ? S.mapStyle : THEMES[theme()].map;
const tabSnap = t => v2() ? (t === 'logistyka' && ui.dp ? 'half' : 'full') : TAB_SNAP[t] || 'half';
function applyUI2(on) {
  const b = document.body, nav = $('nav'); if (!nav) return; if (!ui.nav1) ui.nav1 = nav.innerHTML;
  b.classList.toggle('v2', !!on);
  nav.innerHTML = on ? `<i id="dockInd" class="dock-ind"></i>${NAV2.map(([t, n, ic]) => `<button data-tab="${t}"><svg viewBox="0 0 24 24">${ic}</svg><span>${n}</span></button>`).join('')}` : ui.nav1;
  const mb = $('mapB'); if (mb) mb.hidden = !on;
  const dk = schDark(), m = document.querySelector('meta[name=theme-color]');
  if (on) { b.dataset.scheme = dk ? 'dark' : 'light'; if (m) m.content = dk ? '#141C24' : '#FFFFFF'; } else { delete b.dataset.scheme; delete b.dataset.sec; if (m) m.content = THEMES[theme()].tc; }
  const sty = mapSt(); if (LM && LM.sty !== sty) { LM.ready = false; LM.sty = sty; LM.dpSig = null; try { LM.map.setStyle(styleUrl(sty)); } catch (e) {} }
  ui.snapTab = null; ui.headH = null; ui.camT = null; ui.animTab = null; ui.snapU = {};
  if (!on && (ui.tab === 'pulpit' || ui.tab === 'wiecej')) ui.tab = 'firma';
}
if (MQD && MQD.addEventListener) MQD.addEventListener('change', () => { if (v2() && SCH === 'auto') { applyUI2(true); render(true); } });
function hSeg2() { // Handel: Rynek · Giełda · Internet
  return `<div class="hSeg">${[['magazyn', 'Rynek', 'towary, ceny, kantor'], ['zysk', 'Zyski', 'na towarach'], ['gielda', 'Giełda', 'gracze'], ['bazar', 'Internet', 'ogłoszenia, praca']].map(([t, n, d]) => `<button class="${ui.tab === t ? 'on' : ''}" data-tab="${t}"><b>${n}</b><small>${d}</small></button>`).join('')}</div>`;
}
// ----- kryzys w firmie: obniżka płac wszystkim (zakłady, kierowcy, biura) — nie poniżej minimalnej; po kryzysie 3 dni na przywrócenie -----
const crScope = e => e.sc === 'w' ? '🌍 cały świat' : e.sc === 'c' ? `🗺️ ${CN[e.v] ? CN[e.v].n : e.v}` : `${flag(e.v)} ${esc(cName(e.v))}`;
const crTitle = e => e.ty === 'rec' ? `Recesja — ${e.sc === 'w' ? 'cały świat' : e.sc === 'c' ? (CN[e.v] ? CN[e.v].n : e.v) : esc(cName(e.v))}` : `${e.ty === 'krach' ? 'Krach' : 'Boom'}: ${e.gs.map(g => G[g].n).join(', ')}`;
const crPct = e => `${e.fe > 1 ? '+' : '−'}${Math.round(Math.abs(e.fe - 1) * 100)}%`;
function crMine(s) { // wydarzenia, które bolą Twoją firmę: recesja tam, gdzie działasz, albo krach na to, co produkujesz
  const a = crAct(s); if (!a.length || !s || !s.L) return []; const ls = Object.keys(s.L).filter(lid => LOC[lid]), outs = new Set();
  for (const lid of ls) for (const b of s.L[lid].bld) if (B[b.t]) for (const g in B[b.t].out) outs.add(g);
  return a.filter(e => e.ty === 'rec' ? ls.some(lid => crIn(e, LOC[lid])) : e.ty === 'krach' && e.gs.some(g => outs.has(g)));
}
function wcAll() { return { bs: allB(S), ds: S.drv || [], offs: Object.values(S.off || {}).filter(o => o && LOC[o.lid]) }; }
function wcCost(k) { // płace na dobę ($): teraz i po obniżce o k; ilu ludzi; ilu już na minimalnej
  const { bs, ds, offs } = wcAll(); let now = 0, nw = 0, n = 0, fl = 0;
  for (const { lid, b } of bs) { const mw = minW(wkCC(lid)), w2 = Math.max(mw, b.ww * (1 - k)), c = wkHourCost(b) * 24; now += c; nw += b.ww > 0 ? c * w2 / b.ww : c; n += b.wk; if (b.ww * (1 - k) < mw - 1e-9) fl++; }
  for (const d of ds) { const mw = minW(d.cc), w2 = Math.max(mw, d.w * (1 - k)); now += dayCost(d.w, d.sh); nw += dayCost(w2, d.sh); n++; if (d.w * (1 - k) < mw - 1e-9) fl++; }
  for (const o of offs) { const st = offPart(o.lid).staff, k0 = S.offK || 1, k2 = Math.max(1 / 1.1, k0 * (1 - k)); now += st; nw += st * k2 / k0; n += OFF_N; }
  return { now, nw, n, fl };
}
function wcApply(k) {
  const mine = crMine(S); if (!mine.length) { toast('Obniżka płac jest możliwa tylko w czasie kryzysu'); return false; }
  const { bs, ds } = wcAll(); let q = 0;
  for (const { lid, b } of bs) { const w2 = Math.max(minW(wkCC(lid)), b.ww * (1 - k)); if (w2 >= b.ww - 1e-9) continue; if (b.wc == null) b.wc = b.ww; const real = 1 - w2 / b.ww; b.ww = w2; b.wm = clamp((b.wm ?? 70) - real * 30, 0, 100); const out = Math.round(b.wk * real * .1); b.wk = Math.max(0, b.wk - out); q += out; }
  for (const d of ds) { const w2 = Math.max(minW(d.cc), d.w * (1 - k)); if (w2 >= d.w - 1e-9) continue; if (d.wc == null) d.wc = d.w; const real = 1 - w2 / d.w; d.w = w2; d.m = clamp(d.m - real * 30, 0, 100); }
  S.offK = Math.max(1 / 1.1, (S.offK || 1) * (1 - k));
  const p0 = S.wcut && S.wcut.st !== 'done' ? S.wcut.p : 0;
  S.wcut = { t: S.clock, p: 1 - (1 - p0) * (1 - k), st: 'on', cr: mine.map(e => e.id), end: null, dl: null };
  addNews(S, `✂️ Kryzys: płace obniżone o ${Math.round(k * 100)}% (zakłady, kierowcy, biura)${q ? ` — odeszło ${q} ${pl(q, 'osoba', 'osoby', 'osób')}` : ''}`);
  return true;
}
function wcRestore() {
  let n = 0; for (const { b } of allB(S)) if (b.wc != null) { b.ww = Math.max(b.ww, b.wc); delete b.wc; b.wm = clamp((b.wm ?? 70) + 5, 0, 100); n++; }
  for (const d of S.drv || []) if (d.wc != null) { d.w = Math.max(d.w, d.wc); delete d.wc; d.m = clamp(d.m + 5, 0, 100); n++; }
  S.offK = 1; if (S.wcut) { S.wcut.st = 'done'; S.wcut.te = S.clock; }
  addNews(S, '🤝 Płace przywrócone do poziomu sprzed kryzysu — załogi zadowolone');
}
function wcT(w0, w, ex) { // morale po obniżce: w kryzysie ludzie rozumieją (kara mniejsza), po terminie — złość
  const W = S && S.wcut; if (w0 == null || !W || W.st === 'done') return 0; const pen = Math.max(0, (w0 - w) / Math.max(1e-9, ex) * 80);
  return W.st === 'on' ? pen * .6 : W.st === 'grace' ? pen * .4 : -15; }
// ----- tarcza antykryzysowa: państwo dopłaca 40% pensji (bez obniżek i zwolnień) albo daje tani kredyt — raz na kryzys w firmie -----
const AID_P = .4;
const hcNow = s => allB(s).reduce((a, x) => a + (x.b.wk || 0), 0) + (s.drv || []).length;
const wageH = s => allB(s).reduce((a, x) => a + wkHourCost(x.b), 0) + (s.drv || []).reduce((a, d) => a + dayCost(d.w, d.sh) / 24, 0); // płace na godzinę ($)
const aidLoanAmt = s => Math.max(5000, wageH(s) * 24 * 7);
const crEp = s => s.crEp && !s.crEp.end ? s.crEp : null; // trwający kryzys w firmie
const aidOffer = s => { const ep = crEp(s); return ep && (!s.aid || s.aid.ep !== ep.id) ? ep : null; };
function aidTake(k) {
  const ep = aidOffer(S); if (!ep) return false;
  if (k === 'sub') { if (S.wcut && S.wcut.st !== 'done') { toast('Dopłaty tylko bez obniżki płac — najpierw przywróć płace'); return false; }
    S.aid = { ep: ep.id, k: 'sub', t0: S.clock, base: hcNow(S), st: 'on', paid: 0 };
    addNews(S, `🏛️ Tarcza antykryzysowa: państwo dopłaca ${AID_P * 100}% pensji do końca kryzysu (najwyżej 7 dni) — dopóki nie obniżysz płac i nie zwolnisz ponad 10% ludzi`); return true; }
  const cc = LOC[S.hl].cc, lid = ccLid(S, cc) || S.hl, amt = Math.round(aidLoanAmt(S)), r = BASE_R[tierOf(cc)] * LOAN.kryz.k, tot = amt * (1 + r);
  (S.loans = S.loans || []).push({ id: S.nid++, k: 'kryz', cc, lid, amt, tot, left: tot, r, t0: S.clock, days: LOAN.kryz.days, miss: 0, pen: 0 }); earnC(S, curOf(lid), amt);
  S.aid = { ep: ep.id, k: 'loan', t0: S.clock, amt, st: 'done' };
  addNews(S, `🏛️ Tarcza antykryzysowa: kredyt kryzysowy ${mL(amt, lid)} na 30 dni, oprocentowanie ${(r * 100).toFixed(1).replace('.', ',')}%`); return true;
}
function aidHourly(s) { // dopłaty co godzinę i pilnowanie warunków
  const A = s.aid; if (!A || A.k !== 'sub' || A.st !== 'on') return;
  const ep = crEp(s);
  if (!ep || ep.id !== A.ep || s.clock - A.t0 > 7 * DAY) { A.st = 'end'; addNews(s, `🏛️ Koniec dopłat do pensji — państwo dopłaciło razem ${mH(A.paid)}`); return; }
  if (s.wcut && s.wcut.st === 'on' && s.wcut.t >= A.t0) { A.st = 'lost'; addNews(s, '🏛️ Dopłaty do pensji wstrzymane — obniżyłeś płace'); if (s === S) toast('🏛️ Dopłaty wstrzymane — obniżyłeś płace'); return; }
  if (hcNow(s) < A.base * .9) { A.st = 'lost'; addNews(s, '🏛️ Dopłaty do pensji wstrzymane — zatrudnienie spadło o ponad 10%'); if (s === S) toast('🏛️ Dopłaty wstrzymane — spadło zatrudnienie'); return; }
  const v = wageH(s) * AID_P; earnC(s, homeCur(s), v); fin(s, 'dot', v); A.paid += v;
}
// ----- prognozy analityków (czasem się nie sprawdzają) -----
const fcWhere = f => f.sc === 'c' ? (CN[f.v] ? CN[f.v].n : f.v) : f.sc === 'w' ? 'cały świat' : cName(f.v);
const fcTitle = f => f.ty === 'rec' ? `możliwa recesja — ${fcWhere(f)}` : `${f.gs.map(g => G[g].n).join(', ')} — ceny mogą ${f.ty === 'boom' ? 'wzrosnąć' : 'spaść'}`;
const fcRng = f => { const p = Math.abs(f.f - 1) * 100, r5 = v => Math.max(5, Math.round(v / 5) * 5); return `${f.f > 1 ? '+' : '−'}${r5(p * .75)}…${r5(p * 1.25)}%`; };
function fcMine(s, f) { // czy prognoza dotyczy Twojej firmy (produkujesz albo zużywasz ten towar, albo działasz w tym miejscu)
  if (!s || !s.L) return false; const ls = Object.keys(s.L).filter(l => LOC[l]);
  if (f.ty === 'rec') return ls.some(l => crIn(f, LOC[l]));
  const gs = new Set(); for (const l of ls) for (const b of s.L[l].bld) if (B[b.t]) { for (const g in B[b.t].out) gs.add(g); for (const g in B[b.t].in || {}) gs.add(g); }
  return f.gs.some(g => gs.has(g)) && (f.sc === 'w' || ls.some(l => crIn(f, LOC[l])));
}
function crHourly(s) { // ogłoszenia kryzysów i prognoz, tarcza, pilnowanie terminu przywrócenia płac
  const seen = s.crSeen || (s.crSeen = []), mineIds = new Set(crMine(s).map(e => e.id));
  for (const e of crAct(s)) if (!seen.includes(e.id)) { seen.push(e.id); if (seen.length > 60) seen.splice(0, seen.length - 60);
    const t = `${e.ty === 'boom' ? '📈' : e.ty === 'rec' ? '🌧️' : '📉'} ${crTitle(e)} ${crPct(e)} (${crScope(e).replace(/<[^>]+>/g, '')}, ${durTxt(e.t1 - s.clock)}) — ${e.why}${mineIds.has(e.id) ? ' · dotyczy Twojej firmy' : ''}`;
    addNews(s, t); if (s === S) toast(t.length > 110 ? t.slice(0, 108) + '…' : t); }
  { const fs = s.fcSeen || (s.fcSeen = []);
    for (const f of crFcAct(s)) if (!fs.some(x => x.id === f.id)) { const me = fcMine(s, f), t = `🔮 Analitycy: ${fcTitle(f)} ${fcRng(f)} (${crScope(f).replace(/<[^>]+>/g, '')}) za ok. ${durTxt(f.t0 - s.clock)} — pewność ~${f.conf}%${me ? ' · dotyczy Twojej firmy' : ''}`;
      fs.push({ id: f.id, real: f.real, t0: f.t0, done: 0, txt: f.ty === 'rec' ? `recesji (${fcWhere(f)}) nie było` : `${f.gs.map(g => G[g].n).join(', ')} — ceny bez zmian` }); addNews(s, t); if (s === S && me) toast(t.length > 110 ? t.slice(0, 108) + '…' : t); }
    for (const x of fs) if (!x.done && s.clock >= x.t0) { x.done = 1; if (!x.real) addNews(s, `🔮 Prognoza się nie sprawdziła: ${x.txt}`); }
    if (fs.length > 40) fs.splice(0, fs.length - 40); }
  if (mineIds.size && !crEp(s)) { s.crEp = { id: 'ep' + s.clock, t0: s.clock, end: null }; addNews(s, '🏛️ Kryzys dotyczy Twojej firmy — państwo oferuje tarczę: dopłaty do pensji albo tani kredyt'); }
  else if (!mineIds.size && crEp(s)) s.crEp.end = s.clock;
  aidHourly(s);
  const W = s.wcut; if (!W || W.st === 'done') return;
  for (const { b } of allB(s)) if (b.wc != null && b.ww >= b.wc - 1e-9) delete b.wc;
  for (const d of s.drv || []) if (d.wc != null && d.w >= d.wc - 1e-9) delete d.wc;
  if (!allB(s).some(({ b }) => b.wc != null) && !(s.drv || []).some(d => d.wc != null) && (s.offK || 1) >= 1 - 1e-9) { W.st = 'done'; return; }
  const mine = mineIds.size > 0;
  if (mine && W.st !== 'on') { W.st = 'on'; W.end = W.dl = null; }
  else if (!mine && W.st === 'on') { W.st = 'grace'; W.end = s.clock; W.dl = s.clock + 3 * DAY; addNews(s, '📈 Kryzys minął — związki zawodowe chcą przywrócenia płac w ciągu 3 dni'); if (s === S) toast('Kryzys minął — przywróć płace w ciągu 3 dni'); }
  else if (W.st === 'grace' && s.clock > W.dl) { W.st = 'angry'; for (const { b } of allB(s)) if (b.wc != null) b.wm = clamp((b.wm ?? 70) - 15, 0, 100); for (const d of s.drv || []) if (d.wc != null) d.m = clamp(d.m - 15, 0, 100);
    addNews(s, '✊ Płace nie wróciły po kryzysie — załogi są wściekłe, morale spada, grozi strajk'); if (s === S) toast('✊ Załogi czekają na przywrócenie płac'); }
}
function crCard(full) { // karta kryzysów (Pulpit, Rynek)
  const a = crAct(S), mine = new Set(crMine(S).map(e => e.id)), W = S.wcut && S.wcut.st !== 'done' ? S.wcut : null, F = crFcAct(S), A = S.aid && S.aid.k === 'sub' && S.aid.st === 'on' ? S.aid : null;
  if (!a.length && !W && !F.length && !A) return '';
  let h = `<div class="crC"><div class="crH"><b>${a.some(e => e.ty !== 'boom') ? '📉 Kryzysy na rynkach' : a.length ? '📈 Boom na rynkach' : W ? '✂️ Płace po kryzysie' : '📊 Rynki'}</b><small>wspólne dla wszystkich graczy</small></div>`;
  const srt = a.slice().sort((x, y) => mine.has(y.id) - mine.has(x.id) || (y.ty === 'rec') - (x.ty === 'rec') || Math.abs(y.fe - 1) - Math.abs(x.fe - 1)), lim = ui.crAll ? 99 : Math.max(3, mine.size);
  h += srt.slice(0, lim).map(e => `<div class="crE ${e.ty} ${mine.has(e.id) ? 'me' : ''}"><i>${e.ty === 'boom' ? '📈' : e.ty === 'rec' ? '🌧️' : '📉'}</i><span class="grow"><b>${crTitle(e)}</b><small>${crScope(e)} · ${e.why} · jeszcze ${durTxt(e.t1 - S.clock)}${mine.has(e.id) ? ' · <b>dotyczy Twojej firmy</b>' : ''}</small></span><em>${crPct(e)}</em></div>`).join('') + (srt.length > lim ? `<button class="crMore" data-a="crAll">+ ${srt.length - lim} ${pl(srt.length - lim, 'wydarzenie', 'wydarzenia', 'wydarzeń')} na świecie ›</button>` : ui.crAll && srt.length > 3 ? '<button class="crMore" data-a="crAll">Zwiń</button>' : '');
  if (W && W.st === 'on') h += `<div class="crW">✂️ Płace obniżone o ${Math.round(W.p * 100)}% — po kryzysie masz 3 dni na ich przywrócenie.<button class="btn s" data-a="wcOpen">Płace</button></div>`;
  else if (W && W.st === 'grace') h += `<div class="crW warn">⏳ Kryzys minął — przywróć płace w ciągu ${durTxt(W.dl - S.clock)}, inaczej morale spadnie i grozi strajk.<button class="btn s p" data-a="wcRest">Przywróć płace</button></div>`;
  else if (W && W.st === 'angry') h += `<div class="crW bad">✊ Załogi czekają na przywrócenie płac — morale spada.<button class="btn s p" data-a="wcRest">Przywróć płace</button></div>`;
  if (A) h += `<div class="crW ok">🏛️ Państwo dopłaca ${AID_P * 100}% pensji — ok. ${mH(wageH(S) * AID_P)}/h, razem ${mH(A.paid)}. Warunek: bez obniżek płac i zwolnień.</div>`;
  else if (aidOffer(S)) h += `<button class="crCut aid" data-a="wcOpen"><span class="grow"><b>🏛️ Tarcza antykryzysowa</b><small>państwo dopłaci ${AID_P * 100}% pensji albo da tani kredyt ${mH(aidLoanAmt(S))} — wybierz</small></span><i>›</i></button>`;
  if (mine.size && !W && !A) h += `<button class="crCut" data-a="wcOpen"><span class="grow"><b>✂️ Obniż płace wszystkim pracownikom</b><small>kryzys dotyczy Twojej firmy — zakłady, kierowcy, biura; nie poniżej minimalnej</small></span><i>›</i></button>`;
  if (F.length) { const fs = F.slice().sort((x, y) => fcMine(S, y) - fcMine(S, x) || y.conf - x.conf), fl = ui.crAll ? 99 : 3;
    h += `<div class="crH fc"><b>🔮 Prognozy analityków</b><small>czasem się nie sprawdzają</small></div>` + fs.slice(0, fl).map(f => `<div class="crE fc ${f.ty} ${fcMine(S, f) ? 'me' : ''}"><i>🔮</i><span class="grow"><b>${fcTitle(f).replace(/^./, c => c.toUpperCase())}</b><small>${crScope(f)} · za ok. ${durTxt(f.t0 - S.clock)} · pewność ~${f.conf}%${fcMine(S, f) ? ' · <b>dotyczy Twojej firmy</b>' : ''}</small></span><em>${fcRng(f)}</em></div>`).join('')
      + (fs.length > fl ? `<button class="crMore" data-a="crAll">+ ${fs.length - fl} ${pl(fs.length - fl, 'prognoza', 'prognozy', 'prognoz')} ›</button>` : ''); }
  return h + '</div>';
}
function wcSheet() {
  const m = $('modal'), mine = crMine(S), k = ui.wcK ?? .1, C0 = wcCost(0), C = wcCost(k), { bs, ds, offs } = wcAll(), nw = bs.reduce((a, x) => a + x.b.wk, 0), W = S.wcut && S.wcut.st !== 'done' ? S.wcut : null;
  m.hidden = false;
  const ao = aidOffer(S), A = S.aid && S.aid.ep === (crEp(S) || {}).id ? S.aid : null, amt = aidLoanAmt(S), cc = LOC[S.hl].cc, lr = BASE_R[tierOf(cc)] * LOAN.kryz.k;
  const aid = ao ? `<div class="crAid"><b>🏛️ Tarcza antykryzysowa — wybierz jedno</b>
      <button class="xkCh" data-a="aidSub" ${W ? 'disabled' : ''}><i>💶</i><span><b>Dopłata ${AID_P * 100}% do pensji</b><small>${W ? 'niedostępna — płace już obniżone (przywróć je, żeby skorzystać)' : `ok. ${mH(wageH(S) * AID_P)}/h, do końca kryzysu (najwyżej 7 dni) — dopóki nie obniżysz płac i nie zwolnisz ponad 10% ludzi`}</small></span></button>
      <button class="xkCh" data-a="aidLoan"><i>🏦</i><span><b>Kredyt kryzysowy ${mH(amt)}</b><small>na 30 dni, rata raz na dobę, oprocentowanie ${(lr * 100).toFixed(1).replace('.', ',')}% (zwykły: ${(BASE_R[tierOf(cc)] * 100).toFixed(0)}%+) — tyle co tydzień płac</small></span></button></div>`
    : A ? `<div class="flow" style="margin:8px 0">🏛️ ${A.k === 'sub' ? (A.st === 'on' ? `Państwo dopłaca ${AID_P * 100}% pensji — razem ${mH(A.paid)}. Obniżka płac albo zwolnienia zatrzymają dopłaty.` : `Dopłaty ${A.st === 'lost' ? 'wstrzymane' : 'zakończone'} — państwo dopłaciło ${mH(A.paid)}.`) : `Wziąłeś kredyt kryzysowy ${mH(A.amt)}.`}</div>` : '';
  m.innerHTML = `<div class="sheet bzDet wcS"><div class="row"><b class="grow" style="font-size:19px">📉 Kryzys w firmie</b><button class="btn s" data-a="close">Zamknij</button></div>
    ${mine.length ? `<div class="crC">${mine.map(e => `<div class="crE ${e.ty} me"><i>${e.ty === 'rec' ? '🌧️' : '📉'}</i><span class="grow"><b>${crTitle(e)}</b><small>${crScope(e)} · ${e.why} · jeszcze ${durTxt(e.t1 - S.clock)}</small></span><em>${crPct(e)}</em></div>`).join('')}</div>`
      : '<div class="warn">Teraz żaden kryzys nie dotyczy Twojej firmy — płace obniżysz tylko w kryzysie (recesja tam, gdzie działasz, albo krach na to, co produkujesz).</div>'}${aid}
    ${mine.length ? '<label class="f" style="margin-top:12px">✂️ Obniżka płac</label>' : ''}
    ${W ? `<div class="flow" style="margin:8px 0">Płace są już obniżone o ${Math.round(W.p * 100)}%${W.st === 'on' ? '' : ` — <b>kryzys minął</b>${W.st === 'grace' ? `, przywróć je w ciągu ${durTxt(W.dl - S.clock)}` : ', załogi się złoszczą'}`}.</div>` : ''}
    <div class="mut small" style="margin:8px 0">Obniżka obejmie wszystkich: ${nw.toLocaleString('pl-PL')} ${pl(nw, 'pracownika', 'pracowników', 'pracowników')} w ${bs.length} ${pl(bs.length, 'zakładzie', 'zakładach', 'zakładach')}, ${ds.length} ${pl(ds.length, 'kierowcę', 'kierowców', 'kierowców')} i ${offs.length * OFF_N} ${pl(offs.length * OFF_N, 'osobę', 'osoby', 'osób')} w biurach. Nikt nie zarobi mniej niż płaca minimalna w swoim kraju.</div>
    ${mine.length ? `<label class="f">O ile obniżyć?</label><div class="seg4 wcSeg">${[.05, .1, .2, .3].map(v => `<button class="${Math.abs(k - v) < 1e-6 ? 'on' : ''}" data-a="wcK" data-v="${v}">−${Math.round(v * 100)}%</button>`).join('')}</div>
    <div class="card v2M" style="margin-top:8px"><div class="v2Mr"><span>Płace teraz</span><b>${mH(C0.now)}/dobę</b></div><div class="v2Mr"><span>Po obniżce</span><b>${mH(C.nw)}/dobę</b></div><div class="v2Mr"><span>Oszczędzasz</span><b class="pos">${mH(C0.now - C.nw)}/dobę</b></div>
      ${C.fl ? `<div class="mut small">${C.fl} ${pl(C.fl, 'zakład/kierowca dojdzie', 'zakłady/kierowców dojdzie', 'zakładów/kierowców dojdzie')} do płacy minimalnej — tam obniżka będzie mniejsza.</div>` : ''}</div>
    <div class="mut small" style="margin:8px 2px">Skutki: morale spadnie o ok. ${Math.round(k * 30)} pkt — w kryzysie ludzie rozumieją, więc mniej niż zwykle; odejdzie ok. ${Math.round(nw * k * .1)} ${pl(Math.round(nw * k * .1), 'osoba', 'osoby', 'osób')}. Po kryzysie związki zażądają przywrócenia płac — masz na to 3 dni, potem morale mocno spada i grozi strajk.</div>
    ${A && A.k === 'sub' && A.st === 'on' ? '<div class="warn" style="margin-bottom:8px">Obniżka zatrzyma dopłaty państwa do pensji.</div>' : ''}<button class="btn p" style="width:100%;min-height:48px" data-a="wcGo">✂️ Obniż płace o ${Math.round(k * 100)}%</button>` : ''}
    ${W ? `<button class="btn ${W.st === 'on' ? '' : 'p'}" style="width:100%;margin-top:8px;min-height:46px" data-a="wcRest">🤝 Przywróć płace sprzed kryzysu</button>` : ''}</div>`;
}
function v2Todo() { // co wymaga uwagi — od najpilniejszego
  const T = [], stop = [], wait = [], strike = [];
  for (const lid in S.L) for (const b of S.L[lid].bld) { if (!B[b.t]) continue; if (b.strike) strike.push([lid, b]); else if (b.st && /^Stoi/.test(b.st)) stop.push([lid, b]); else if (b.st && b.st.startsWith('🚜')) wait.push([lid, b]); }
  for (const c in S.w || {}) if (S.w[c] < -.5) T.push({ s: 'h', ic: '💸', t: `Ujemne saldo: ${fmtC(S.w[c], c)}`, d: 'Wymień walutę w kantorze albo weź kredyt — inaczej przyjdzie komornik', a: 'goKantor', b: 'Kantor' });
  for (const [lid, b] of strike) T.push({ s: 'p', ic: '✊', t: `Strajk: ${B[b.t].n}`, d: `${LOC[lid].n} — załoga nie pracuje. Odpowiedz w kadry.xyx albo podnieś płacę`, go: 'kp:msg', b: 'Kadry' });
  stop.slice(0, 3).forEach(([lid, b]) => T.push({ s: 'p', ic: '⛔', t: `${B[b.t].n} stoi`, d: `${LOC[lid].n} · ${b.st.replace(/^Stoi — /, '')}`, a: 'bGo', l: lid, b: 'Pokaż' }));
  if (stop.length > 3) T.push({ s: 'p', ic: '⛔', t: `Stoi jeszcze ${stop.length - 3} ${pl(stop.length - 3, 'zakład', 'zakłady', 'zakładów')}`, d: 'Zobacz w Produkcji', tab: 'budowa', b: 'Produkcja' });
  if (wait.length) T.push({ s: 'p', ic: '🚜', t: `${wait.length} ${pl(wait.length, 'zakład czeka', 'zakłady czekają', 'zakładów czeka')} na dowóz z innej działki`, d: 'Magazyn na tej samej działce co zakład = wsad od razu', a: 'bGo', l: wait[0][0], b: 'Pokaż' });
  { const W = S.wcut && S.wcut.st !== 'done' ? S.wcut : null, mc = crMine(S);
    if (W && W.st !== 'on') T.push({ s: 'd', ic: W.st === 'angry' ? '✊' : '⏳', t: 'Przywróć płace po kryzysie', d: W.st === 'angry' ? 'Termin minął — morale spada, grozi strajk' : `Kryzys minął — zostało ${durTxt(W.dl - S.clock)}`, a: 'wcRest', b: 'Przywróć' });
    else if (mc.length && aidOffer(S)) T.push({ s: 'd', ic: '🏛️', t: 'Kryzys — państwo oferuje pomoc', d: `${crTitle(mc[0]).replace(/<[^>]+>/g, '')} ${crPct(mc[0])} — dopłaty do pensji albo tani kredyt; możesz też obniżyć płace`, a: 'wcOpen', b: 'Wybierz' });
    else if (mc.length && !W && !(S.aid && S.aid.st === 'on')) T.push({ s: 'd', ic: '📉', t: 'Kryzys dotyczy Twojej firmy', d: `${crTitle(mc[0]).replace(/<[^>]+>/g, '')} ${crPct(mc[0])} — możesz obniżyć płace wszystkim`, a: 'wcOpen', b: 'Płace' }); }
  const nm = (S.msgs || []).filter(m => m.st === 'new').length;
  if (nm) T.push({ s: 'd', ic: '✉️', t: `${nm} ${pl(nm, 'nowa wiadomość', 'nowe wiadomości', 'nowych wiadomości')} od pracowników`, d: 'Odpowiedz, żeby morale nie spadało', go: 'kp:msg', b: 'Odpowiedz' });
  const nd = S.veh.filter(u => !drvsOf(S, u).length).length;
  if (nd && !ui.noDrv) T.push({ s: 't', ic: '🧑‍✈️', t: `${nd} ${pl(nd, 'pojazd', 'pojazdy', 'pojazdów')} bez kierowcy`, d: 'Bez kierowcy pojazd nie wyjedzie — zatrudnij na praca.xyx', go: 'pr', b: 'Zatrudnij' });
  const vw = allU().filter(([u]) => u.st === 'idle' && u.wait && /brak|pieniędzy|nie ma |za mało/i.test(u.wait));
  if (vw.length) T.push({ s: 't', ic: '🚚', t: `${vw.length} ${pl(vw.length, 'pojazd czeka', 'pojazdy czekają', 'pojazdów czeka')}`, d: `${uName(vw[0][0], vw[0][1])}: ${vw[0][0].wait}`, tab: 'logistyka', b: 'Transport' });
  for (const cc in S.lic || {}) if (!offOf(cc)) T.push({ s: 'p', ic: '🏢', t: `Brak biura: ${cName(cc)}`, d: 'Masz licencję, ale bez biura nie kupisz tam działki', tab: 'budowa', b: 'Budowa' });
  for (const x of (S.imp || []).filter(y => y.st === 'term' && y.left > 1e-6).slice(0, 3)) { const fr = (x.freeT || 0) - S.clock;
    T.push({ s: 't', ic: '📦', t: `W terminalu czeka: ${uq(x.left, x.g)} ${G[x.g].n}`, d: `${LOC[x.to] ? LOC[x.to].n : ''} · ${fr > 0 ? `składowanie za darmo jeszcze ${durTxt(fr)}` : 'płacisz składowe za każdą dobę'}`, a: 'dpNew', v: 'in', b: 'Odbierz' }); }
  for (const lid in S.L) { const L = S.L[lid], st = pkStat(L), M = cxMap(L); for (const k in st) { const e = st[k]; if (e.need > 0 && e.eff < e.need) { const pid = plots(L).find(p => (M[p.id] ?? p.id) == k);
    T.push({ s: 'p', ic: '🅿️', t: `Za mało parkingu: ${LOC[lid].n}`, d: `${e.need} ${pl(e.need, 'osoba', 'osoby', 'osób')} na zmianie, ${e.cap ? `${e.cap} miejsc${e.wj ? '' : ' bez wjazdu z ulicy'}` : 'brak parkingu'}${S.clock < (S.pkG || 0) ? ` — skargi zaczną się za ${durTxt(S.pkG - S.clock)}` : ' — morale spada'}`, a: 'pInfo', l: lid, p: pid ? pid.id : '', b: 'Buduj' }); } } }
  { const nb = S.veh.filter(u => !(u.q > 0) && uRq(u).some(t => G[t.g] && noCarry(u, false, t.g))); if (nb.length) { const g = uRq(nb[0]).find(t => G[t.g] && noCarry(nb[0], false, t.g)).g;
    T.push({ s: 't', ic: '🚫', t: `${nb.length} ${pl(nb.length, 'pojazd nie może', 'pojazdy nie mogą', 'pojazdów nie może')} wozić swojego towaru`, d: `${noCarry(nb[0], false, g)} — ${LAW[g] ? 'kup lawetę albo zmień pojazd w trasie' : 'zmień towar w trasie'}`, a: 'dpGarage', b: 'Pojazdy' }); } }
  if (fbUnread()) T.push({ s: 'd', ic: '📬', t: 'Odpowiedź na Twoje zgłoszenie', d: 'Twórca gry odpisał albo zmienił status', a: 'fbMine', b: 'Otwórz' });
  if (!Object.values(S.L).some(L => L.bld.length)) T.push({ s: 'p', ic: '🏗️', t: 'Postaw pierwszy zakład', d: 'Kup działkę w Produkcji i zbuduj farmę albo kopalnię', tab: 'budowa', b: 'Zacznij' });
  return T;
}
const v2At = r => r.a ? `data-a="${r.a}"${r.l ? ` data-l="${r.l}"` : ''}${r.p ? ` data-p="${r.p}"` : ''}${r.v ? ` data-v="${r.v}"` : ''}` : r.go ? `data-a="v2Go" data-v="${r.go}"` : `data-tab="${r.tab}"`;
function vPulpit() {
  const T = v2Todo(), F = finSum(S), R = F.r || {}, all = allU(), mv = all.filter(([u]) => u.st !== 'idle').length;
  const bs = []; for (const lid in S.L) for (const b of S.L[lid].bld) if (B[b.t]) bs.push(b);
  const bad = bs.filter(b => b.strike || (b.st && /^Stoi|^🚜/.test(b.st))).length, off = bs.filter(b => b.off).length;
  const wt = all.filter(([u]) => u.st === 'idle' && u.r).length, fr = all.filter(([u]) => u.st === 'idle' && !u.r).length;
  const wages = -((R.plac || 0) + (R.placz || 0) + (R.placa || 0)), hc = homeCur();
  let h = `<div class="v2Do">${T.length ? T.map(r => `<button class="v2R" data-sec="${r.s}" ${v2At(r)}><span class="v2Ri">${r.ic}</span><span class="grow"><b>${esc(r.t)}</b><small>${esc(r.d)}</small></span><span class="v2Rb">${r.b}</span></button>`).join('')
    : '<div class="v2Ok"><b>Wszystko działa</b><small>Zakłady pracują, pojazdy jeżdżą — nic nie czeka na Twoją decyzję.</small></div>'}</div>` + crCard();
  h += `<h2>Twoja firma teraz</h2><div class="v2Secs">
    <div class="v2S" data-sec="p" data-tab="budowa" role="button"><div class="v2Sh"><span>Produkcja</span><i>›</i></div><div class="v2Sm"><em>${bs.length}</em> ${pl(bs.length, 'zakład', 'zakłady', 'zakładów')}</div>
      <div class="v2Ss">${bs.length ? `${bs.length - bad - off} pracuje${bad ? ` · <span class="neg">${bad} stoi</span>` : ''}${off ? ` · ${off} wyłączone` : ''} · płace ${mH(wages)}/h` : 'Kup działkę i postaw pierwszy zakład'}</div></div>
    <div class="v2S" data-sec="t" data-tab="logistyka" role="button"><div class="v2Sh"><span>Transport</span><i>›</i></div><div class="v2Sm"><em>${all.length}</em> ${pl(all.length, 'pojazd', 'pojazdy', 'pojazdów')}</div>
      <div class="v2Ss">${all.length ? `${mv} w trasie · ${fr} wolne${wt ? ` · ${wt} czeka` : ''}${(S.vg || []).length ? ` · ${(S.vg || []).length} ${pl((S.vg || []).length, 'grupa', 'grupy', 'grup')}` : ''}` : 'Kup dostawczak w zakładce Transport'}</div></div>
    <div class="v2S" data-sec="h" data-tab="magazyn" role="button"><div class="v2Sh"><span>Handel</span><i>›</i></div><div class="v2Sm"><em class="${(R.sprz || 0) > 0 ? 'pos' : ''}">${mH(R.sprz || 0)}</em> sprzedaż na godzinę</div>
      <div class="v2Ss">zakupy ${mH(-(R.zak || 0))}/h · kantor, giełda, kontrakty</div></div></div>`;
  const ws = Object.keys(S.w).filter(c => c === hc || Math.abs(S.w[c]) >= .5).sort((a, b) => (b === hc) - (a === hc) || S.w[b] / rate(b) - S.w[a] / rate(a));
  h += `<h2>Pieniądze</h2><div class="card v2M">
    <div class="v2Mr"><span>Wartość firmy</span><b>${mH(worth())}</b></div>
    <div class="v2Mr"><span>Wynik na godzinę</span><b class="${S.inc >= 0 ? 'pos' : 'neg'}">${S.inc >= 0 ? '+' : ''}${mH(S.inc)}/h</b></div>
    <div class="v2W">${ws.map(c => `<span class="${S.w[c] < 0 ? 'neg' : ''}"><b>${Math.round(S.w[c]).toLocaleString('pl-PL')}</b> ${c}</span>`).join('')}</div>
    <div class="btns"><button class="btn s" data-a="goKantor">💱 Kantor</button><button class="btn s" data-tab="firma">Finanse i kredyty</button></div></div>`;
  h += `<h2>Szybkie akcje</h2><div class="v2Q">
    <button data-sec="t" data-a="dpNew" data-v="send"><span>🚚</span><b>Wyślij towar</b><small>sprzedaj albo przewieź</small></button>
    <button data-sec="t" data-a="dpNew" data-v="in"><span>📥</span><b>Przywóz</b><small>do Twojego magazynu</small></button>
    <button data-sec="h" data-a="dpNew" data-v="buy"><span>🛒</span><b>Kup towar</b><small>od firmy w okolicy</small></button>
    <button data-sec="p" data-tab="budowa"><span>🏗️</span><b>Buduj</b><small>działki i zakłady</small></button>
    <button data-sec="t" data-a="v2Go" data-v="pr"><span>🧑‍✈️</span><b>Zatrudnij</b><small>kierowców na praca.xyx</small></button>
    <button data-sec="d" data-a="v2Go" data-v="kp:all"><span>👥</span><b>Pracownicy</b><small>grafik, płace, morale</small></button>
    <button data-sec="h" data-a="imOpen"><span>🌍</span><b>Import z zagranicy</b><small>statek, pociąg, samolot, TIR — bez własnych</small></button></div>`;
  return h;
}
function vWiecej() {
  const it = [['🏢', 'Firma i finanse', 'Pieniądze, płace, kredyty, statystyki, licencje', 'data-tab="firma"'], ['🏆', 'Ranking', `Sezon ${S.season} — Twoje miejsce i nagrody`, 'data-tab="ranking"'],
    ['🗺️', 'Mapa', 'Cały ekran mapy; pociągnij panel w górę, żeby wrócić', 'data-a="v2Map"'], ['🌐', 'Internet', 'Ogłoszenia, kontrakty, praca, kadry', 'data-tab="bazar"'],
    ['⚙️', 'Ustawienia', 'Konto, powiadomienia, kolory, aktualizacje', 'data-a="settings"'], ['🐞', 'Zgłoś błąd', 'Opisz i dodaj zrzut ekranu', 'data-a="fbOpen" data-v="bug"'],
    ['💡', 'Zaproponuj zmianę', 'Ulepszenie albo nowa funkcja', 'data-a="fbOpen" data-v="upg"'], ['↩️', 'Stary interfejs', 'Wróć do poprzedniego wyglądu', 'data-a="ui2" data-v="0"']];
  return `<div class="v2L">${it.map(([ic, n, d, a]) => `<button class="v2Li" ${a}><span class="v2Ri">${ic}</span><span class="grow"><b>${n}</b><small>${d}</small></span><i>›</i></button>`).join('')}</div>
    <div class="mut small" style="margin:14px 4px">Nowy interfejs to wersja testowa (beta). Co jest niejasne — napisz w „Zaproponuj zmianę”.</div>`;
}

// ===== POWŁOKA: mapa w tle, panel od dołu, dok, motywy, kamera =====
const TABS = ['firma', 'budowa', 'magazyn', 'logistyka', 'gielda', 'bazar', 'ranking'];
const THEMES = {
  noc: { n: 'Nocna zmiana', d: 'Asfalt nocą, światła sodowe', map: 'caros', tc: '#0E1620', pv: ['#0E1620', '#152130', '#FFB23E', '#3FD0E0'] },
  hala: { n: 'Hala', d: 'Jasny beton i żółte oznaczenia', map: 'liberty', tc: '#D9DDE0', pv: ['#D9DDE0', '#F4F5F6', '#F2BE0A', '#141414'] },
  szklo: { n: 'Szkło', d: 'Przezroczyste panele nad granatową mapą', map: 'szklo', tc: '#0A1018', pv: ['#1D2B55', 'rgba(12,18,28,.55)', '#7CF0D2', '#A99BFF'] },
};
const theme = () => THEMES[document.body.dataset.theme] ? document.body.dataset.theme : 'noc';
const cssV = k => getComputedStyle(document.body).getPropertyValue(k).trim() || '#FFB23E';
function setTheme(k) {
  if (!THEMES[k]) return;
  document.body.dataset.theme = k; try { localStorage.setItem('xyx_theme', k); } catch (e) {}
  const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = THEMES[k].tc;
  if (S) { S.theme = k; S.mapStyle = THEMES[k].map; }
  if (LM) { LM.ready = false; LM.sty = THEMES[k].map; LM.dpSig = null; try { LM.map.setStyle(styleUrl(LM.sty)); } catch (e) {} }
}
const TAB_SNAP = { firma: 'half', budowa: 'half', magazyn: 'half', logistyka: 'half', gielda: 'full', bazar: 'full', ranking: 'half' };
const SNAPS = ['peek', 'half', 'full'];
const topH = () => { const t = $('top'); return t ? Math.round(t.getBoundingClientRect().bottom) : 100; };
function snapPx(k) {
  const H = innerHeight, nav = $('nav'), dock = nav ? H - nav.getBoundingClientRect().top : 80, top = topH();
  return k === 'peek' ? Math.round(dock + 88) : k === 'full' ? H - top - (v2() ? 0 : 8) : Math.round(clamp(H * .5, Math.min(320, H - top - 40), H - top - 60));
}
function mapPad() {
  const sh = parseFloat(document.documentElement.style.getPropertyValue('--sh')) || innerHeight * .5, top = topH();
  return { top: top + 10, bottom: Math.max(0, Math.min(sh, innerHeight - top - 140)) + 6, left: 14, right: 14 };
}
function applySnap(anim = true) {
  const sh = $('sheet'); if (!sh) return;
  const px = document.body.classList.contains('nomap') ? innerHeight : snapPx(ui.snap || 'half');
  document.documentElement.style.setProperty('--sh', px + 'px');
  document.documentElement.style.setProperty('--topH', topH() + 'px');
  sh.dataset.snap = ui.snap || 'half';
  if (LM && LM.el.isConnected) try { anim && !RM ? LM.map.easeTo({ padding: mapPad(), duration: 480 }) : LM.map.setPadding(mapPad()); } catch (e) {}
}
function setSnap(k, user) { ui.snap = k; if (user) (ui.snapU || (ui.snapU = {}))[ui.tab] = k; applySnap(); }
function initSheet() {
  const sh = $('sheet'); if (!sh || sh.dataset.init) return; sh.dataset.init = 1;
  let y0 = 0, h0 = 0, drag = false, moved = false, lastY = 0, lastT = 0, vy = 0;
  const down = e => {
    if (e.target.closest('button,input,select,a,label')) return;
    drag = true; moved = false; y0 = lastY = e.clientY; lastT = performance.now(); vy = 0; h0 = sh.getBoundingClientRect().height; sh.classList.add('drag');
  };
  const move = e => {
    if (!drag) return; const dy = e.clientY - y0, now = performance.now(); if (Math.abs(dy) > 5) moved = true;
    vy = .7 * vy + .3 * (e.clientY - lastY) / Math.max(1, now - lastT); lastY = e.clientY; lastT = now;
    document.documentElement.style.setProperty('--sh', clamp(h0 - dy, snapPx('peek') * .75, snapPx('full')) + 'px');
  };
  const up = () => {
    if (!drag) return; drag = false; sh.classList.remove('drag');
    const h = sh.getBoundingClientRect().height, ord = SNAPS.map(k => [k, snapPx(k)]); let k;
    if (!moved) k = ui.snap === 'full' ? 'half' : ui.snap === 'half' ? 'full' : 'half';
    else if (Math.abs(vy) > .4) k = vy < 0 ? (ord.find(([, p]) => p > h + 8) || ['full'])[0] : ([...ord].reverse().find(([, p]) => p < h - 8) || ['peek'])[0];
    else k = ord.reduce((a, b) => Math.abs(b[1] - h) < Math.abs(a[1] - h) ? b : a)[0];
    setSnap(k, true);
  };
  for (const id of ['handle', 'shead']) $(id).addEventListener('pointerdown', down);
  addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  addEventListener('resize', () => applySnap(false));
}
function headOf() {
  const t = ui.tab;
  if (t === 'logistyka' && ui.dp) return { t: ui.dp.m === 'send' ? 'Nowy kurs' : ui.dp.m === 'in' ? 'Przywóz' : 'Zakupy', s: `Krok ${ui.dp.st + 1} z 4: ${DPST[ui.dp.m][ui.dp.st].toLowerCase()}`, a: '<button class="btn s" data-a="dpX">Anuluj</button>' };
  if (t === 'pulpit') { const n = v2Todo().length; return { t: 'Pulpit', s: n ? `${n} ${pl(n, 'sprawa czeka', 'sprawy czekają', 'spraw czeka')} na Ciebie` : 'Wszystko działa' }; }
  if (t === 'wiecej') return { t: 'Więcej', s: 'Firma i finanse, ranking, mapa, ustawienia' };
  if (t === 'firma') return { t: v2() ? 'Firma i finanse' : 'Firma', s: `${S.ceo ? 'Prezes ' + esc(S.ceo) + ', ' : ''}siedziba: ${esc(LOC[S.hl].n)}` };
  if (t === 'budowa' && S && pOver()) { const n = Object.values(S.L).reduce((x, L) => x + L.bld.filter(b => B[b.t]).length, 0), m = Object.values(S.L).filter(L => L.bld.length).length; return { t: 'Produkcja', s: `${n} ${pl(n, 'zakład', 'zakłady', 'zakładów')} w ${m} ${pl(m, 'miejscowości', 'miejscowościach', 'miejscowościach')}` }; }
  if (t === 'budowa') { const l = LOC[ui.bl]; return l ? { t: esc(l.n), s: `${flag(l.cc)} ${esc(cName(l.cc))}${l.pop ? ', ' + popTxt(l.pop) + ' mieszk.' : ''}` } : { t: 'Budowa', s: '' }; }
  if (t === 'magazyn') return { t: 'Rynek', s: 'Kantor, składy, kontrakty, ceny', a: '<button class="btn s b" data-a="dpNew" data-v="buy">🛒 Zakupy</button>' };
  if (t === 'logistyka') { const all = allU(), mv = all.filter(([u]) => u.st !== 'idle').length; return { t: 'Transport', s: all.length ? `${mv} w trasie, ${all.length - mv} wolnych` : 'Pojazdy i statki' }; }
  if (t === 'zysk') return { t: 'Zyski', s: 'Koszt i zysk na 1 sztuce każdego wyrobu', a: '<button class="btn s" data-tab="magazyn">Rynek</button>' };
  if (t === 'gielda') return { t: 'Giełda', s: 'Handel z innymi graczami' };
  if (t === 'bazar') return { t: 'Ogłoszenia', s: ui.bzSite === 'kt' ? 'Kontrakty firm i graczy' : ui.bzSite === 'pr' ? 'Kierowcy szukający pracy i Twoje ogłoszenia' : 'Pojazdy, działki i licytacje komornicze' };
  return { t: 'Ranking', s: `Sezon ${S.season}` };
}
function renderHead() {
  const el = $('shead'), H = headOf(), html = `<div class="grow"><h1>${H.t}</h1><div class="sub">${H.s}</div></div>${H.a ? `<div class="acts">${H.a}</div>` : ''}`;
  if (ui.headH === html) return; ui.headH = html;
  const sw = el.dataset.t !== H.t; el.innerHTML = html; el.dataset.t = H.t;
  if (sw && !RM) { el.classList.remove('swap'); void el.offsetWidth; el.classList.add('swap'); }
}
function fitPts(ps, maxZoom, pitch = 40) {
  if (!LM || !ps.length) return;
  let a = [ps[0][1], ps[0][0]], b = [...a];
  for (const p of ps) { if (!isFinite(p[0]) || !isFinite(p[1])) continue; a = [Math.min(a[0], p[1]), Math.min(a[1], p[0])]; b = [Math.max(b[0], p[1]), Math.max(b[1], p[0])]; }
  try { LM.map.fitBounds([a, b], { padding: { top: 40, bottom: 24, left: 64, right: 64 }, maxZoom, pitch, duration: RM ? 0 : 1200 }); } catch (e) {} // padding mapy (panel) dolicza się sam
}
function camFor(tab) { // ruch kamery przy zmianie zakładki
  if (!LM || !S) return; const m = LM.map, pad = mapPad();
  const fly = (lid, z, pitch) => { const l = LOC[lid]; if (l) try { m.flyTo({ center: [l.lo, l.la], zoom: z, pitch, bearing: 0, padding: pad, duration: RM ? 0 : 1500, essential: true }); } catch (e) {} };
  const own = Object.keys(S.L).map(l => [LOC[l].la, LOC[l].lo]);
  if (tab === 'firma') fly(S.hl, 13.4, 60);
  else if (tab === 'budowa') fly(ui.bl, LOC[ui.bl] && LOC[ui.bl].t === 'm' ? 12.6 : 13.6, 52);
  else if (tab === 'magazyn') fly(ui.ml || S.hl, 12.2, 45);
  else if (tab === 'logistyka') { if (ui.dp) { ui.dpCam = null; return; } const ps = allU().map(([u]) => uPos(u)).filter(p => p && isFinite(p[0])); fitPts(ps.length ? [...ps, ...own] : own, 12.5); }
  else if (tab === 'gielda' || tab === 'bazar') fitPts(own.length ? own : [[LOC[S.hl].la, LOC[S.hl].lo]], 8.5, 30);
  else if (tab === 'pulpit' || tab === 'wiecej') fly(S.hl, 12.4, 45);
  else if (tab === 'ranking') { const b = MAPS[LOC[S.hl].c].box; try { m.fitBounds([b[0], b[1]], { padding: 10, pitch: 0, bearing: 0, duration: RM ? 0 : 1500 }); } catch (e) {} }
}
// punkty i trasa kursu na mapie świata
const RA = { raf: 0, iv: 0, k: 0, t: 0 };
const DASH = [[0, 4, 3], [.5, 4, 2.5], [1, 4, 2], [1.5, 4, 1.5], [2, 4, 1], [2.5, 4, .5], [3, 4, 0], [0, .5, 3, 3.5], [0, 1, 3, 3], [0, 1.5, 3, 2.5], [0, 2, 3, 2], [0, 2.5, 3, 1.5], [0, 3, 3, 1], [0, 3.5, 3, .5]];
function stopRA() { cancelAnimationFrame(RA.raf); clearInterval(RA.iv); RA.raf = RA.iv = 0; }
function routeAnim() {
  stopRA(); if (!LM) return;
  const m = LM.map, a = cssV('--acc'), b = cssV('--sec'), full = ['interpolate', ['linear'], ['line-progress'], 0, b, 1, a];
  const set = (ly, p, v) => { try { m.setPaintProperty(ly, p, v); } catch (e) {} };
  if (RM) { set('xy-dpr-l', 'line-gradient', full); set('xy-dpr-a', 'line-opacity', 0); return; }
  set('xy-dpr-a', 'line-opacity', 0);
  const t0 = performance.now(), step = t => {
    const k = Math.min(1, (t - t0) / 1600), p = clamp(1 - (1 - k) ** 3, .002, .997);
    set('xy-dpr-l', 'line-gradient', k >= 1 ? full : ['interpolate', ['linear'], ['line-progress'], 0, b, p, a, p + .002, 'rgba(0,0,0,0)']);
    if (k < 1) { RA.raf = requestAnimationFrame(step); return; }
    set('xy-dpr-a', 'line-opacity', .9);
    RA.iv = setInterval(() => { RA.k = (RA.k + 1) % DASH.length; RA.t += .2; set('xy-dpr-a', 'line-dasharray', DASH[RA.k]); set('xy-dp-h', 'circle-radius', 17 + 5 * Math.sin(RA.t)); }, 70);
  };
  RA.raf = requestAnimationFrame(step);
}
function drawDP() {
  const lm = LM; if (!lm || !lm.ready || !lm.map.getSource('xy-dp')) return;
  const on = !!(ui.dp && ui.tab === 'logistyka'), pts = on ? ui.dpMap || [] : [], lines = on ? ui.dpLines || [] : [];
  const sig = JSON.stringify([pts.map(p => [p.i, p.on, +(+p.la).toFixed(4), +(+p.lo).toFixed(4), p.c]), lines.map(l => l.k + ':' + l.geo.length)]);
  if (sig !== lm.dpSig) {
    lm.dpSig = sig;
    try {
      lm.map.getSource('xy-dp').setData({ type: 'FeatureCollection', features: pts.filter(p => isFinite(p.la) && isFinite(p.lo)).map(p => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [p.lo, p.la] },
        properties: { i: p.i, c: p.c, t: String(p.t || '').slice(0, 34), on: p.on ? 1 : 0, fx: p.i < 0 ? 1 : 0 } })) });
      lm.map.getSource('xy-dpr').setData({ type: 'FeatureCollection', features: lines.map(l => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: l.geo }, properties: { k: l.k } })) });
    } catch (e) {}
    if (lines.length) routeAnim(); else stopRA();
  }
  const ck = on ? ui.dp.m + ui.dp.st + (lines.length ? 'r' : '') + (ui.dp.pick ? ui.dp.pick.id || ui.dp.pick.vid : '') : null;
  if (on && ck !== ui.dpCam) { ui.dpCam = ck; const ps = [...pts.map(p => [p.la, p.lo]), ...lines.flatMap(l => l.geo.map(c => [c[1], c[0]]))]; if (ps.length) fitPts(ps, 14, 45); }
  if (!on) ui.dpCam = null;
}
const IQM5 = [['all', 'Ile jest', 'wozi wszystko, co jest w składzie'], ['tot', 'Razem', 'przywieź łącznie i koniec'], ['fix', 'Stała ilość', 'poniżej połowy — dowozi całą'], ['keep', 'Zapas', 'dowozi brakującą ilość'], ['need', 'Pod zapotrzeb.', 'zapas na X godzin pracy zakładów']];
const iqOn = d => !!d && (d.m === 'in' || (d.m === 'send' && !!d.iqM && d.iqM !== 'all' && !!d.drop && d.drop.k === 'st' && !!d.pick && d.pick.k === 'st')); // przywóz zawsze; kurs z własnych składów — gdy wybrano ilość
function iqNew(P, d, extra) { // nowy przywóz/kurs z ilością (razem / stała / zapas / pod zapotrzebowanie)
  if (!iqOn(d) || !(d.iqX > 0) || !P.drop || P.drop.k !== 'st') return null; const id = 'iq' + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  (S.iq = S.iq || {})[id] = { id, m: ['keep', 'fix', 'need'].includes(d.iqM) ? d.iqM : 'tot', x: +d.iqX, done: 0, lid: P.drop.lid, mid: P.drop.id, n: stripN(P.drop), g: P.g, t0: S.clock, ...(extra || {}) }; return id; }
function dpRte(P, g, want, full) { const r = { pk: P.pick, dr: P.drop, g, want, full: !!full, rt2: { km: P.r1.km, s: P.r1.s }, auto: rAuto(P.drop, g, ui.dp), after: ui.dp.after || 'best' }, iq = iqNew(P, ui.dp); if (iq) r.iq = iq; return r; }
function dpLaunch() { // wyjazd zaplanowanego kursu
  advance(S, gNow());
  const P = dpPlan(); if (!P || !P.ready || !(P.q > 0)) { render(true); return; }
  const { u, ship } = P, g = P.g, want = iqOn(ui.dp) && ui.dp.rt && ['tot', 'fix'].includes(ui.dp.iqM) && ui.dp.iqX > 0 ? fl(Math.min(P.q, ui.dp.iqX)) : P.q; let fee = 0;
  if (ui.dp.addQ && P.pick.k !== 'veh' && uRq(u).length) { // kolejne zlecenie do kolejki pojazdu
    if (!ship && grpOf(u)) { toast('Pojazd jest w grupie — zlecenia dodaj w grupie'); render(true); return; }
    if (iqOn(ui.dp) && !(ui.dp.iqX > 0)) { toast('Ustaw, ile przywieźć'); return; }
    const r = dpRte(P, g, want, ui.dp.full && P.pick.k === 'st'), cur = u.r, a = [...uRq(u), r]; rtRev(P.pp, P.dp);
    u.rq = a; u.rqi = u.rqi ?? a.indexOf(cur); u.r = cur;
    if (u.st === 'idle' && !u.pend && !(u.q > 0)) { u.wait = ''; routeNext(S, u, ship); }
    ui.dp = null; ui.camT = null; save(); toast(`${uName(u, ship)}: zlecenie ${a.length} dodane — robi je po kolei`); render(true); return; }
  if (u.st !== 'idle' || u.pend) { render(true); return; }
  if (!ship && grpOf(u)) { grpDrop(S, u); toast(`${uName(u, false)} wychodzi z grupy — jedzie Twoim kursem`); }
  if (!ship && !drvOn(S, u)) { // bez kierowcy na zmianie: kurs nie, trasa — czeka na zmianę
    if (!ui.dp.rt || P.pick.k === 'veh') { toast(drvWait(S, u)); render(true); return; }
    rqSet(u, dpRte(P, g, want, ui.dp.full && P.pick.k === 'st')); rtRev(P.pp, P.dp);
    u.wait = drvWait(S, u); ui.dp = null; ui.camT = null; save(); toast(`${uName(u, ship)}: trasa ustawiona — ${u.wait}`); render(true); return;
  }
  u.dr = P.drop;
  if (P.pick.k === 'veh') fee = goDrop(S, u, ship, 0);
  else if (!P.leg0 && P.pick.k === 'st') { // towar ze składu na miejscu
    const L = S.L[P.pick.lid], rt = ui.dp.rt, full = rt && ui.dp.full, one = pkOnly({ dr: P.drop }, P.pick), have = one ? stQ(L, P.pick.id, g) : invOf(L, g);
    if (rt && (full ? have < want - 1e-6 : have * G[g].w < .01)) { // trasa startuje od czekania w składzie
      rqSet(u, dpRte(P, g, want, full)); rtRev(P.pp, P.dp);
      u.pos = P.pp; routeNext(S, u, ship); ui.dp = null; ui.camT = null; save(); toast(`${uName(u, ship)}: trasa ustawiona — ${full ? 'czeka na pełny ładunek' : 'czeka na towar'}`); render(true); return;
    }
    const took = fl(one ? takeSt(L, P.pick.id, g, full ? want : Math.min(want, have), uName(u, ship)) : takeL(L, g, full ? want : Math.min(want, have), P.pick.id, uName(u, ship))); if (took <= 0) { toast('Tego towaru już tu nie ma'); render(true); return; }
    u.g = g; u.q = took; u.pos = P.pp; fee = goDrop(S, u, ship, took * G[g].w);
    if (!fee) { putL(L, g, took, P.pick.id); u.g = null; u.q = 0; }
  } else fee = goPick(S, u, ship, P.pick, P.drop, g, want);
  if (!fee) { toast(`Za mało ${curOf(u.at)} na kurs`); render(true); return; }
  if (ui.dp.rt && P.pick.k !== 'veh') { rqSet(u, dpRte(P, g, want, ui.dp.full && P.pick.k === 'st')); rtRev(P.pp, P.dp); }
  ui.dp = null; ui.camT = null; save();
  toast(`${uName(u, ship)} w drodze · ${durTxt(u.t1 - u.t0)}${u.r ? ' · trasa w kółko' : ''}`); render(true);
}

const VIEWS = { zysk: vZysk, firma: vFirma, budowa: vBudowa, magazyn: vMagazyn, logistyka: vLogistyka, gielda: vGielda, bazar: vBazar, ranking: vRanking, pulpit: vPulpit, wiecej: vWiecej };
const RM = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
function tweenCash() { // licznik gotówki płynnie dobija do wartości
  const el = $('cash'), hc = homeCur(), to = wal(S, hc), from = ui.cashShown ?? to;
  cancelAnimationFrame(ui.cashRaf);
  if (RM || Math.abs(to - from) < 1) { ui.cashShown = to; el.textContent = fmtC(to, hc); return; }
  el.classList.remove('up', 'down'); void el.offsetWidth; el.classList.add(to > from ? 'up' : 'down');
  const t0 = performance.now(), step = t => {
    const k = Math.min(1, (t - t0) / 650), e = 1 - (1 - k) ** 3;
    ui.cashShown = from + (to - from) * e; el.textContent = fmtC(ui.cashShown, hc);
    if (k < 1) ui.cashRaf = requestAnimationFrame(step);
  };
  ui.cashRaf = requestAnimationFrame(step);
}
function renderTop() {
  $('coName').textContent = S.name;
  document.documentElement.style.setProperty('--me', S.color);
  $('clock').textContent = tstr(S.hour) + ' · Sezon ' + S.season + (TCFG.m !== 'local' ? (TCFG.k === 0 ? ' · ⏸ pauza' : TCFG.k !== 1 ? ` · ⏩ ×${kTxt(TCFG.k)}` : '') : '');
  tweenCash();
  $('cash').style.color = wal(S, homeCur()) < 0 ? 'var(--bad)' : '';
  const nw = Object.keys(S.w || {}).filter(c => c !== homeCur() && Math.abs(S.w[c]) >= .5).length;
  S.inc = finSum(S).op; // na bieżąco, także w pierwszej godzinie
  $('inc').textContent = (S.inc >= 0 ? '+' : '') + mH(S.inc) + '/h';
  const ws = Object.keys(S.w).filter(c => c === homeCur() || Math.abs(S.w[c]) >= .5).sort((a, b) => (b === homeCur()) - (a === homeCur()) || S.w[b] / rate(b) - S.w[a] / rate(a));
  const wb = $('wbar'), html = ws.map(c => `<span class="${S.w[c] < 0 ? 'neg' : ''}"><b>${Math.round(S.w[c]).toLocaleString('pl-PL')}</b> ${c}</span>`).join('') + `<button data-a="goKantor" aria-label="Kantor">+</button>`;
  if (wb && wb.innerHTML !== html) wb.innerHTML = html; void nw;
  $('seasonFill').style.width = ((S.hour % SEASON_H) / SEASON_H * 100) + '%';
}
// ----- morph: podmienia w DOM tylko to, co się zmieniło — animacje nie startują od nowa, przewinięcie, obrazki i fokus zostają -----
const MTPL = document.createElement('template');
function morph(el, html) { MTPL.innerHTML = html; mKids(el, MTPL.content); MTPL.innerHTML = ''; }
const mSame = (a, b) => a.nodeType === b.nodeType && a.nodeName === b.nodeName && (a.nodeType !== 1 || (a.id === b.id && a.getAttribute('data-a') === b.getAttribute('data-a')));
function mAttrs(o, n) {
  for (let i = o.attributes.length - 1; i >= 0; i--) { const at = o.attributes[i].name; if (!n.hasAttribute(at) && !(at === 'open' && o.tagName === 'DETAILS')) o.removeAttribute(at); }
  for (const { name, value } of n.attributes) if (o.getAttribute(name) !== value) o.setAttribute(name, value); }
function mKids(a, b) {
  let o = a.firstChild;
  for (const n of [...b.childNodes]) {
    if (!o) { a.appendChild(n); continue; }
    const nx = o.nextSibling;
    if (!mSame(o, n)) a.replaceChild(n, o);
    else if (o.nodeType !== 1) { if (o.nodeValue !== n.nodeValue) o.nodeValue = n.nodeValue; }
    else if (/^(INPUT|TEXTAREA|SELECT)$/.test(o.tagName)) { if (o !== document.activeElement && o.outerHTML !== n.outerHTML) a.replaceChild(n, o); } // pole, w którym piszesz, zostaje nietknięte
    else { mAttrs(o, n); mKids(o, n); }
    o = nx;
  }
  while (o) { const nx = o.nextSibling; a.removeChild(o); o = nx; } }
{ const m = document.getElementById('modal'); if (m && window.MutationObserver) { let was = m.hidden, t;
  new MutationObserver(() => { if (was && !m.hidden) { m.classList.add('op'); clearTimeout(t); t = setTimeout(() => m.classList.remove('op'), 450); } was = m.hidden; }).observe(m, { attributes: true, attributeFilter: ['hidden'] }); } }
function render(force) {
  if (!S) return;
  renderTop();
  const ae = document.activeElement;
  if (ui.gesture || (!force && ae && (ae.tagName === 'INPUT' || ae.tagName === 'SELECT'))) return;
  document.body.classList.toggle('brw', ui.tab === 'bazar'); // Ogłoszenia = przeglądarka na pełny ekran
  initSheet();
  const v = $('view');
  if (!VIEWS[ui.tab]) ui.tab = v2() ? 'pulpit' : 'firma';
  if (v2()) document.body.dataset.sec = SEC2[ui.tab] || 'd';
  { const html = (v2() && (ui.tab === 'magazyn' || ui.tab === 'gielda') ? hSeg2() : '') + VIEWS[ui.tab](), k = ui.tab + (v2() ? 2 : 1);
    if (ui.vK !== k || !v.firstChild) { v.innerHTML = html; ui.vK = k; } else { morph(v, html); if (v.classList.contains('enter')) [...v.children].forEach((c, i) => c.style.setProperty('--i', Math.min(i, 12))); } }
  bshRef();
  if (ui.vsh) { const m = $('modal'), sh = m.querySelector('.vshS'); if (m.hidden || !sh || ui.dp) ui.vsh = null; else { const x = vSheetHtml(); if (!x) { m.hidden = true; ui.vsh = null; } else if (x !== ui.vshH) { morph(m, x); ui.vshH = x; } } }
  xkRefresh();
  if (ui.tab === 'bazar') { const c = v.querySelector('.bzCats'), on = c && c.querySelector('.on'); if (c) c.scrollLeft = ui.bzCatX ?? (on ? Math.max(0, on.offsetLeft - (c.clientWidth - on.offsetWidth) / 2) : 0); }
  if (ui.dpTop) { ui.dpTop = false; v.scrollTop = 0; }
  if (ui.tab !== ui.animTab && !RM) { // wejście zakładki: karty wjeżdżają kaskadowo
    ui.animTab = ui.tab; v.classList.remove('enter'); void v.offsetWidth;
    [...v.children].forEach((c, i) => c.style.setProperty('--i', Math.min(i, 12)));
    v.classList.add('enter'); clearTimeout(ui.animT); ui.animT = setTimeout(() => v.classList.remove('enter'), 1000);
  }
  const nt = v2() ? NAVT2(ui.tab) : ui.tab === 'zysk' ? 'magazyn' : ui.tab;
  document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', b.dataset.tab === nt));
  $('nav').style.setProperty('--ti', Math.max(0, v2() ? NAV2.findIndex(x => x[0] === nt) : TABS.indexOf(ui.tab === 'zysk' ? 'magazyn' : ui.tab)));
  renderHead(); renderUpd(); renderTut();
  const on = lmapOn(); document.body.classList.toggle('nomap', !on);
  const placing = !!(ui.placeB || ui.place);
  if (ui.snapTab !== ui.tab) { ui.snapTab = ui.tab; ui.dpSn = !!ui.dp; ui.snap = (v2() ? null : (ui.snapU || {})[ui.tab]) || tabSnap(ui.tab); applySnap(); }
  else if (placing !== !!ui.placeSnap) { ui.placeSnap = placing; setSnap(placing ? 'peek' : (v2() ? null : (ui.snapU || {})[ui.tab]) || tabSnap(ui.tab)); }
  else if (v2() && !!ui.dp !== !!ui.dpSn) { ui.dpSn = !!ui.dp; setSnap(tabSnap(ui.tab)); } // nowy interfejs: przy planowaniu kursu widać mapę
  else if (!ui.snapOk) applySnap(false);
  ui.snapOk = true;
  if (on) {
    mountLM(ui.bc, ui.bl);
    if (ui.camT !== ui.tab) { ui.camT = ui.tab; camFor(ui.tab); }
    drawDP();
  }
}
function renderUpd() {
  morph($('upd'), ui.update ? `<div class="updbar"><div class="grow" style="flex:1"><b>Nowa wersja ${esc(ui.update.v)}</b><div class="mut small">Masz ${esc(VERSION)}</div></div><button class="btn p s" data-a="getUpd">${IS_WEB() ? 'Odśwież' : 'Pobierz'}</button></div>` : '');
}
let toastT;
function toast(t) { const el = $('toast'); el.textContent = t; el.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('show'), 2200); }

function settings() {
  $('modal').hidden = false;
  $('modal').innerHTML = `<div class="sheet"><div class="row"><b class="grow" style="font-size:17px">Ustawienia</b><button class="btn s" data-a="close">Zamknij</button></div>
    <label class="f" for="ceo">Imię prezesa</label><input id="ceo" maxlength="20" value="${esc(S.ceo)}">
    <label class="f" for="nm">Nazwa firmy</label><div class="row"><input id="nm" maxlength="24" value="${esc(S.name)}"><button class="btn p" data-a="name">Zapisz</button></div>
    <h2>Nowy interfejs (beta)</h2><div class="card"><div class="row"><div class="grow"><b>Nowy interfejs</b><div class="mut small">Pulpit z tym, co wymaga uwagi, 5 zakładek zamiast 7, kolor dla każdej części gry, jasny albo ciemny jak telefon. Wersja testowa — wrócisz w każdej chwili.</div></div>
      <button class="tgl ${UI2 ? 'on' : ''}" data-a="ui2" role="switch" aria-checked="${UI2}" aria-label="Nowy interfejs"><i></i></button></div>
      ${UI2 ? `<label class="f">Kolory</label><div class="btns">${[['auto', 'Jak telefon'], ['light', 'Jasne'], ['dark', 'Ciemne']].map(([k, n]) => `<button class="toggle ${SCH === k ? 'on' : ''}" data-a="ui2Sch" data-v="${k}">${n}</button>`).join('')}</div>` : ''}</div>
    <h2>Konto</h2><div class="card"><div class="row"><div class="grow">${USER ? `<b>${isAdmin() ? 'admin <span class="ltag g">ADMIN</span>' : esc(USER.email)}</b><div class="mut small">Zapis w chmurze${cloudAt ? ': ' + new Date(cloudAt).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' }) : ' włączony'}</div>`
      : '<b>Gość</b><div class="mut small">Gra zapisana tylko na tym telefonie</div>'}</div>
      ${USER ? '<button class="btn" data-a="logout">Wyloguj</button>' : `<button class="btn p" data-a="toLogin" ${FB ? '' : 'disabled'}>Załóż konto</button>`}</div></div>
    <h2>Zgłoszenia i pomysły</h2><div class="fbHub">
      <button class="fbB" data-a="fbOpen" data-v="bug"><span class="fbIc">🐞</span><span class="grow"><b>Zgłoś błąd</b><small>Coś nie działa albo liczy się źle — opisz i dodaj zrzut ekranu</small></span><span class="mut">›</span></button>
      <button class="fbB" data-a="fbOpen" data-v="upg"><span class="fbIc">💡</span><span class="grow"><b>Zaproponuj ulepszenie lub nową funkcję</b><small>Co dodać do gry albo zrobić lepiej</small></span><span class="mut">›</span></button>
      ${USER ? `<button class="fbB" data-a="fbMine"><span class="fbIc">📬</span><span class="grow"><b>Moje zgłoszenia</b><small>${FBMY.list.length ? `${FBMY.list.length} ${pl(FBMY.list.length, 'wysłane', 'wysłane', 'wysłanych')} · status i odpowiedzi twórcy` : 'Status i odpowiedzi twórcy'}</small></span>${fbUnread() ? `<span class="brBadge">${fbUnread()}</span>` : ''}<span class="mut">›</span></button>` : ''}</div>
    ${LN() ? `<h2>Powiadomienia</h2><div class="card"><label class="chk"><input type="checkbox" data-in="notif" ${S.notif !== false ? 'checked' : ''}> Powiadomienia, gdy nie grasz</label>
      <div class="mut small" style="margin:4px 0 0 32px">Fabryki zasną za godzinę, pojazd dojechał, brakuje na kontrakt albo ratę, koniec sezonu.</div></div>` : ''}
    ${UI2 ? '' : `<h2>Wygląd</h2><div class="themes">${Object.entries(THEMES).map(([k, t]) => `<button class="theme ${theme() === k ? 'on' : ''}" data-a="theme" data-v="${k}"><div class="tv" style="background:${t.pv[0]}"><u style="background:${t.pv[2]}"></u><i style="background:${t.pv[1]};border:1px solid ${t.pv[3]}"></i></div><b>${t.n}</b></button>`).join('')}</div>
    <div class="mut small" style="margin:6px 2px 0">${THEMES[theme()].d}. Motyw zmienia też wygląd mapy.</div>`}
    <h2>Mapa</h2><div class="card"><div class="row"><div class="grow">${S.mapMode === 'svg' ? 'Prosta (offline)' : 'Szczegółowa — drogi, miasta (internet)'}<div class="mut small">© OpenFreeMap, © OpenMapTiles, © OpenStreetMap</div></div>
      <button class="btn" data-a="mapMode">${S.mapMode === 'svg' ? 'Szczegółowa' : 'Prosta'}</button></div>
      ${S.mapMode === 'svg' ? '' : `<div class="btns">${Object.entries(MSTYLES).map(([k, n]) => `<button class="toggle ${(S.mapStyle || 'caros') === k ? 'on' : ''}" data-a="mapStyle" data-v="${k}">${n}</button>`).join('')}</div>`}</div>
    <h2>Aktualizacje</h2><div class="card"><div class="row"><div class="grow">Wersja: <b>${esc(VERSION)}</b><div class="mut small">Źródło: github.com/${REPO}</div></div><button class="btn" data-a="chkUpd">Sprawdź</button></div></div>
    <h2>Gra</h2><div class="card"><div class="mut small">Czas rzeczywisty: 1 godzina gry = 1 godzina. Zakłady i pojazdy działają też, gdy gra jest zamknięta (do 10 dni).</div>
    <div class="btns"><button class="btn" data-a="tutAgain">Powtórz samouczek</button><button class="btn" data-a="reset" style="${ui.resetArm ? 'background:var(--bad);color:#fff' : ''}">${ui.resetArm ? 'Na pewno? Kliknij ponownie' : 'Zacznij od nowa'}</button></div></div></div>`;
}

// ================== AKCJE ==================
function act(a, d) {
  switch (a) {
    case 'tab': if (d.t === 'budowa' && ui.tab !== 'budowa' && !ui.placeB) ui.psub = null; ui.tab = d.t; $('view').scrollTop = 0; break;
    case 'bc': ui.bc = d.c; break;
    case 'bl': {
      ui.bl = d.l; ui.bc = LOC[d.l].c; if (!d.fromMap) ui.bFind = false;
      const z = zOf(ui.bc); if (z.k > 1 && !d.fromMap) { const [x, y] = MAPS[ui.bc].pts[d.l]; zoomAt(ui.bc, z.k, x, y); }
      if (!d.fromMap) ui.panTo = true;
      break;
    }
    case 'mapMode': S.mapMode = S.mapMode === 'svg' ? 'osm' : 'svg'; ui.noGL = false; $('modal').hidden = true; break;
    case 'mapStyle': S.mapStyle = d.v; if (LM) { LM.ready = false; LM.sty = d.v; LM.map.setStyle(styleUrl(d.v)); } $('modal').hidden = true; break;
    case 'auMode': au.mode = d.v; au.err = ''; au.info = ''; renderAuth(); return;
    case 'auGoogle': auGoogle(); return;
    case 'auShow': au.show = !au.show; renderAuth(); return;
    case 'auGuest': try { localStorage.setItem('xyx_guest', '1'); } catch (e) {} SAVE_KEY = SAVE; startGame(load(SAVE) || newState()); return;
    case 'logout': try { localStorage.removeItem('xyx_guest'); } catch (e) {} logout(); return;
    case 'toLogin': try { localStorage.removeItem('xyx_guest'); } catch (e) {} save(); S = null; $('modal').hidden = true; $('wiz').hidden = true; au.mode = 'register'; renderAuth(); return;
    case 'dep': ui.dep = d.v || null; break;
    case 'recipes': openRecipes(); return;
    case 'priceMap': openPriceMap(); return;
    case 'goKantor': ui.tab = 'magazyn'; render(true); setTimeout(() => { const k = document.querySelector('.kantor'); if (k) k.scrollIntoView({ behavior: 'smooth' }); }, 50); return;
    case 'exMax': ui.ex.amt = String(Math.floor(Math.max(0, wal(S, ui.ex.from)) * 100) / 100); break;
    case 'exch': {
      const e = ui.ex, a = parseFloat(String(e.amt).replace(',', '.')) || 0;
      if (a <= 0) { toast('Wpisz kwotę'); return; }
      if (a > wal(S, e.from) + 1e-6) { toast(`Masz tylko ${fmtC(wal(S, e.from), e.from)}`); return; }
      const got = a / rate(e.from) * rate(e.to) * (1 - SPREAD);
      S.w[e.from] = wal(S, e.from) - a; S.w[e.to] = wal(S, e.to) + got; e.amt = '';
      toast(`Wymieniono ${fmtC(a, e.from)} → ${fmtC(got, e.to)}`); break;
    }
    case 'placeMode': if (!isAdmin()) return; ui.place = true; toast('Dotknij mapy, gdzie ma powstać miejscowość'); break;
    case 'placeOff': ui.place = false; break;
    case 'npSet': ui.np.t = d.v; foundSheet(); return;
    case 'npPort': ui.np.port = !ui.np.port; foundSheet(); return;
    case 'admDel': adminDel(d.id); return;
    case 'admTsel': ADM.tsel = d.m ? { m: d.m, k: +d.k } : null; renderAdmin(); return;
    case 'admTk': { const k = +String(($('admK') || {}).value || '').replace(',', '.'); if (!(k >= 0 && k <= 3600)) { toast('Podaj tempo od 0 do 3600'); return; } ADM.tsel = { m: 'fast', k }; renderAdmin(); return; }
    case 'admTset': admSetTime(ADM.tsel); return;
    case 'fbOpen': fbOpen(d.v); return;
    case 'imOpen': imOpen(d.g || null, d.l || (ui.dp && ui.dp.drop && ui.dp.drop.lid) || null); return;
    case 'imO': if (ui.im) { ui.im.o = { lid: d.l, fid: d.id }; ui.im.m = null; ui.im.to = null; imSheet(); } return;
    case 'imM': if (ui.im) { ui.im.m = d.v; ui.im.to = null; imSheet(); } return;
    case 'imQk': if (ui.im) { ui.im.q = fl(+d.v); imSheet(); } return;
    case 'imBuy': imBuy(); return;
    case 'imOwn': { const I = ui.im, g = I && I.g, o = I && I.o && imOffers(g, I.cc).find(x => x.lid === I.o.lid && x.f.id === I.o.fid); if (!o) return; // ten sam kontynent: kurs własnym pojazdem (przywóz do magazynu)
      const tp = LOC[I.tl] || LOC[S.hl], mg = imMags(I.cc).sort((a, b) => gcL(tp, LOC[a.lid]) - gcL(tp, LOC[b.lid])), m0 = mg.find(y => y.lid === I.tl) || mg[0]; if (!m0) { toast('Najpierw postaw magazyn'); return; }
      const [la, lo] = stPos(m0.lid, m0.st), grp = ui.dp && ui.dp.grp;
      ui.dp = { m: 'in', st: 3, dir: 1, rt: !!grp, grp, g, drop: { k: 'st', lid: m0.lid, id: m0.st.id, la, lo, n: m0.st.n, n2: `${m0.st.n} (${LOC[m0.lid].n})` },
        pick: { k: 'f', lid: o.lid, id: o.f.id, la: o.f.la, lo: o.f.lo, g, pr: o.pu, n: o.f.n, n2: `${o.f.n} (${LOC[o.lid].n})`, ic: '🏪' } };
      ui.im = null; $('modal').hidden = true; ui.tab = 'logistyka'; ui.dpTop = true; render(true); return; }
    case 'ui2': { UI2 = d.v === '0' ? false : d.v === '1' ? true : !UI2; try { localStorage.setItem('xyx_ui2', UI2 ? '1' : '0'); } catch (e) {} applyUI2(UI2); ui.tab = UI2 ? 'pulpit' : 'firma';
      $('modal').hidden = true; $('view').scrollTop = 0; render(true); toast(UI2 ? 'Nowy interfejs (beta) włączony — wrócisz w Więcej albo w Ustawieniach' : 'Przywrócono stary interfejs'); return; }
    case 'ui2Sch': SCH = d.v; try { localStorage.setItem('xyx_sch', SCH); } catch (e) {} applyUI2(true); render(true); settings(); return;
    case 'v2Map': if (ui.snap === 'peek') setSnap(tabSnap(ui.tab)); else { ui.camT = null; setSnap('peek'); render(true); } return;
    case 'v2Go': { const [s0, c0] = String(d.v).split(':'); $('modal').hidden = true; if (ui.tab !== 'bazar') { ui.brOpen = Date.now(); ui.brEver = 1; } ui.tab = 'bazar'; brNav({ s: s0, c: c0 || 'all', err: null }, 600); $('view').scrollTop = 0; render(true); return; }
    case 'fbK': if (ui.fb) { ui.fb.k = d.v; fbSheet(); } return;
    case 'fbSend': fbSend(); return;
    case 'fbImDel': if (ui.fb) { ui.fb.imgs.splice(+d.i, 1); fbSheet(); } return;
    case 'fbView': if (ui.fb && ui.fb.imgs[+d.i]) fbView(ui.fb.imgs[+d.i]); return;
    case 'fbViewX': if (ADM.on && !ui.fbBack) { $('modal').hidden = true; return; } if (ui.fbBack === 'mine') fbMineSheet(); else if (ui.fbBack === 'fb') fbSheet(); else $('modal').hidden = true; return;
    case 'fbMine': fbMineSheet(); return;
    case 'admFbF': ADM.fbF = d.v; renderAdmin(); return;
    case 'admFbSt': { const x = (ADM.fb || []).find(y => y.id === d.id); if (!x || x.st === d.v) return; admFbUpd(d.id, { st: d.v, up: Date.now() }, `Status: ${FB_ST[d.v][0]}`); return; }
    case 'admFbRe': { const t = ($('fbRe_' + d.id) || {}).value, x = (ADM.fb || []).find(y => y.id === d.id); if (!x || !t || !t.trim()) { toast('Wpisz odpowiedź'); return; }
      const now = Date.now(); admFbUpd(d.id, { re: t.trim().slice(0, 2000), rt: now, up: now, st: x.st === 'new' ? 'wip' : x.st }, 'Odpowiedź wysłana — gracz zobaczy ją w grze'); return; }
    case 'admFbDel': if (ADM.fbDel !== d.id) { ADM.fbDel = d.id; renderAdmin(); return; } ADM.fbDel = null;
      if (DB && isAdmin()) { DB.collection('zgloszenia').doc(d.id).delete().then(() => toast('Usunięto zgłoszenie')).catch(e => toast('Błąd: ' + (e.code || e.message))); DB.collection('zglImg').doc(d.id).delete().catch(() => {}); } return;
    case 'admFbView': { const im = (ADM.fbImg || {})[d.id]; ui.fbBack = ''; if (Array.isArray(im) && im[+d.i]) { const m = $('modal'); m.hidden = false; m.innerHTML = `<div class="imgV" data-a="fbViewX"><img src="${im[+d.i]}" alt="Zdjęcie"><button class="btn s" data-a="fbViewX">Zamknij</button></div>`; } return; }
    case 'admTab': ADM.tab = d.v; if (d.v !== 'miejsca') ui.place = false; renderAdmin(); return;
    case 'admCont': ADM.cid = d.c; renderAdmin(); return;
    case 'admPl': admPlayer(d.id); return;
    case 'admEd': admEdit(d.id); return;
    case 'edSet': if (d.k === 'port') ui.ed.port = !ui.ed.port; else ui.ed[d.k] = d.v; edSheet(); return;
    case 'edSave': {
      const e = ui.ed, l = LOC[e.id], n = clean(e.n).trim().slice(0, 30), la = parseFloat(String(e.la).replace(',', '.')), lo = parseFloat(String(e.lo).replace(',', '.'));
      if (!n) { $('edErr').textContent = 'Wpisz nazwę.'; return; }
      if (!isFinite(la) || !isFinite(lo)) { $('edErr').textContent = 'Złe współrzędne.'; return; }
      const b = MAPS[l.c].box; if (lo < b[0][0] || lo > b[1][0] || la < b[0][1] || la > b[1][1]) { $('edErr').textContent = 'Poza obszarem kontynentu.'; return; }
      const data = { n, t: e.t, pop: Math.max(0, Math.round(+e.pop || 0)), port: e.port ? 1 : 0, la: +la.toFixed(4), lo: +lo.toFixed(4), ts: Date.now() };
      edWrite(e.g ? data : { ...data, id: e.id, ov: true, c: l.c, del: !!e.hidden }, `Zapisano: ${n}`); return;
    }
    case 'edHide': edWrite({ id: ui.ed.id, ov: true, c: LOC[ui.ed.id].c, del: true, ts: Date.now() }, 'Ukryto u wszystkich graczy'); return;
    case 'edDel': edWrite({ del: true }, 'Usunięto'); return;
    case 'edRestore': {
      if (!DB || !isAdmin()) return;
      const id = ui.ed.id;
      if (ui.ed.ov && !ui.ed.g) DB.collection('places').doc(id).delete().then(() => toast('Przywrócono oryginał')).catch(er => toast('Błąd: ' + (er.code || er.message)));
      else DB.collection('places').doc(id).set({ del: false }, { merge: true }).then(() => toast('Przywrócono'));
      $('modal').hidden = true; return;
    }
    case 'admLL': {
      const la = parseFloat(String($('admLa').value).replace(',', '.')), lo = parseFloat(String($('admLo').value).replace(',', '.'));
      if (!isFinite(la) || !isFinite(lo)) { toast('Podaj współrzędne'); return; }
      const c = CONT.find(c => { const b = MAPS[c.id].box; return lo >= b[0][0] && lo <= b[1][0] && la >= b[0][1] && la <= b[1][1]; });
      if (!c) { toast('Poza obszarem gry'); return; }
      placeAtLL(c.id, la, lo); return;
    }
    case 'npFound': {
      const p = ui.np, n = (p.n || '').replace(/[<>&"'`\\]/g, '').trim().slice(0, 22);
      if (!n) { $('npErr').textContent = 'Wpisz nazwę.'; return; }
      if (LOCS.some(l => l.c === p.c && norm(l.n) === norm(n))) { $('npErr').textContent = 'Taka miejscowość już istnieje.'; return; }
      if (p.adm) { adminAdd({ n, c: p.c, t: p.t, la: p.la, lo: p.lo, port: p.port ? 1 : 0, ld: p.ld, pop: Math.max(0, Math.round(+p.pop || 0)) }); return; }
      if (!canC(S, homeCur(), FOUND[p.t])) return;
      payC(S, homeCur(), FOUND[p.t]);
      const id = 'u' + S.nid++;
      S.custom.push({ id, c: p.c, n, t: p.t, la: p.la, lo: p.lo, port: p.port ? 1 : 0, ld: p.ld });
      registerCustom(S); ensureL(S, id); ui.bl = id; ui.place = false; ui.np = null; $('modal').hidden = true;
      addNews(S, `Założono ${p.t === 'm' ? 'miasto' : 'wieś'}: ${n}`); toast(`${n} założona!`); break;
    }
    case 'zoom': {
      const cid = ui.bc, z = zOf(cid), m = MAPS[cid];
      if (+d.z === 0) { z.k = 1; z.x = z.y = 0; break; }
      const [sx, sy] = z.k === 1 && +d.z > 0 && MAPS[cid].pts[ui.bl] ? MAPS[cid].pts[ui.bl] : [z.x + m.w / z.k / 2, z.y + m.h / z.k / 2];
      zoomAt(cid, z.k * (+d.z > 0 ? 2 : .5), sx, sy); break;
    }
    case 'ml': ui.ml = d.l; break;
    case 'goBuild': ui.bc = d.c; ui.tab = 'budowa'; ui.psub = 'build'; break;
    case 'lic': {
      const c = licCost(d.cc), cu = curOfCC(d.cc); if (S.lic[d.cc] || !canC(S, cu, c)) return;
      payC(S, cu, c); S.lic[d.cc] = true; S.c[LOC[ui.bl].c] = {}; addNews(S, `Licencja: ${cName(d.cc)}`); toast(`${flag(d.cc)} Licencja na ${cName(d.cc)}!`); break;
    }
    case 'offOpen': { const cc = LOC[d.l].cc, c = offCost(d.l), o = offOf(cc); if (!hasLic(d.l) || (o && o.lid === d.l) || (o && o.hq)) return;
      if (!canL(d.l, c)) { toast(`Za mało ${curOf(d.l)}`); return; }
      payC(S, curOf(d.l), c); fin(S, 'biuro', -c); (S.off = S.off || {})[cc] = { lid: d.l, t: S.clock };
      addNews(S, `🏢 ${o ? 'Przeniesiono biuro' : 'Otwarto biuro'}: ${LOC[d.l].n} (${cName(cc)}) — ${mL(c, d.l)}, czynsz ${mL(offRent(d.l), d.l)}/dobę`); toast(`🏢 Biuro w ${LOC[d.l].n} — możesz kupować działki w: ${cName(cc)}`); break; }
    case 'plotPick': ui.placeB = { k: 'plot', lid: d.l, sz: +d.sz }; ui.flyB = d.l; break;
    case 'pMove': $('modal').hidden = true; ui.bc = LOC[d.l].c; ui.bl = d.l; ui.tab = 'budowa'; ui.psub = 'build'; ui.placeB = { k: 'mvp', lid: d.l, id: +d.p }; ui.flyB = d.l; window.scrollTo({ top: 0, behavior: 'smooth' }); break;
    case 'bGo': $('modal').hidden = true; ui.bc = LOC[d.l].c; ui.bl = d.l; ui.tab = 'budowa'; ui.psub = 'build'; ui.panTo = true; break;
    case 'pbOff': ui.placeB = null; break;
    case 'zysk': zyskSheet(d.l, d.id); return;
    case 'snapT': ui.snap = ui.snap === false; try { localStorage.setItem('xyx_snap', ui.snap ? '1' : '0'); } catch (e) {} break;
    case 'pbAuto': { const p = ui.placeB; ui.placeB = null; if (!p || p.k !== 'plot') break; act('plotBuy', { l: p.lid, sz: p.sz }); return; }
    case 'plotBuy': {
      const sz = +d.sz, l = LOC[d.l], L0 = S.L[d.l], c = plotCost(d.l, sz);
      if (!canOp(d.l)) { toast(opWhy(d.l)); return; }
      if (pCount(L0, sz) >= PLIM[l.t][sz]) { toast(`Limit działek (${PSZ[sz].n.toLowerCase()}) w: ${l.n}`); return; }
      if (!canL(d.l, c)) { toast(`Za mało ${curOf(d.l)}`); return; }
      let pos = isFinite(d.la) && isFinite(d.lo) ? [+d.la, +d.lo] : findSpot(d.l, PSZ[sz].m);
      if (!pos) { toast('Brak wolnego miejsca w tej miejscowości'); return; }
      payC(S, curOf(d.l), c); const L = ensureL(S, d.l), p = { id: S.nid++, sz, lv: 1, la: pos[0], lo: pos[1], g: 0 }; plots(L).push(p);
      let wt = ''; if (d.rsd != null) { p.rot = +d.rot || 0; p.rd = { sd: +d.rsd, L: +d.rl }; const c2 = wjCost(d.l, p, p.rd.sd); // przy ulicy: od razu wjazd
        if (canL(d.l, c2)) { payC(S, curOf(d.l), c2); fin(S, 'dz', -c2); p.wj = p.rd.sd; wt = ` · ${snapTxt({ n: d.rn, sd: p.wj })} (${mL(c2, d.l)})`; } PKV++; }
      ui.plot = p.id; ui.flyP = pos; toast(`${pName(p)} — ${l.n}${wt}${d.nos ? ' — brak ulicy w pobliżu, bez przyciągania' : ''}`); break;
    }
    case 'pSel': ui.plot = ui.plot == d.p ? null : +d.p; break;
    case 'bFind': ui.bFind = !ui.bFind; if (ui.bFind) ui.locQ = ''; $('view').scrollTop = 0; break;
    case 'pInfo': plotSheet(d.l, d.p); return;
    case 'pBuild': $('modal').hidden = true; ui.plot = +d.p; ui.bl = d.l; ui.bc = LOC[d.l].c; ui.tab = 'budowa'; ui.psub = 'build'; ui.dep = null; render(true);
      setTimeout(() => { const e = document.querySelector('.deph'); if (e) e.scrollIntoView({ behavior: 'smooth' }); }, 60); return;
    case 'pLv': case 'pSize': {
      const L = S.L[d.l], p = plots(L).find(x => x.id == d.p); if (!p) return;
      const c = a === 'pLv' ? pLvCost(d.l, p) : pSizeCost(d.l, p);
      if ((a === 'pLv' ? p.lv >= PMAX : p.sz >= 2) || !canL(d.l, c)) return;
      const np = { ...p, lv: p.lv + (a === 'pLv' ? 1 : 0), sz: p.sz + (a === 'pSize' ? 1 : 0) };
      if (a === 'pSize' && pCount(L, np.sz) >= PLIM[LOC[d.l].t][np.sz]) { toast(`Limit działek (${PSZ[np.sz].n.toLowerCase()}) w: ${LOC[d.l].n}`); return; }
      const ids = cxIds(L, p.id), m = cxMain(L, p.id), keep = plots(L).filter(x => ids.has(x.id)).map(x => [x, x.la, x.lo]), lv0 = p.lv, sz0 = p.sz, e0 = rdEdge(L, ids);
      p.lv = np.lv; p.sz = np.sz; cxLay(L); const e1 = rdEdge(L, ids); // przy ulicy: bok od ulicy zostaje na miejscu, działka rośnie w głąb
      if (e0 && e1) { m.la = +(m.la + e0.y - e1.y).toFixed(6); m.lo = +(m.lo + e0.x - e1.x).toFixed(6); cxLay(L); }
      const er = keep.map(([x]) => spotErr(d.l, x.la, x.lo, rotS(x), ids)).find(Boolean);
      if (er) { p.lv = lv0; p.sz = sz0; for (const [x, la, lo] of keep) { x.la = la; x.lo = lo; } cxLay(L); toast('Brak miejsca, żeby powiększyć działkę — przenieś ją w wolne miejsce'); return; }
      payC(S, curOf(d.l), c);
      toast(a === 'pLv' ? `${pName(p)}: poziom ${p.lv} — miejsce na ${p.lv} budynki` : `Działka powiększona: ${pName(p).toLowerCase()}`);
      if (!$('modal').hidden) { save(); plotSheet(d.l, p.id); render(); return; } break;
    }
    case 'pkUp': { const L = S.L[d.l], p = L && plots(L).find(x => x.id == d.p); if (!p) return; const c = pkUpCost(d.l, p);
      if ((p.pk || 0) >= PKMAX || (!p.pk && pFree(L, p) < 1)) return; if (!canL(d.l, c)) { toast(`Za mało ${curOf(d.l)}`); return; }
      payC(S, curOf(d.l), c); fin(S, 'dz', -c); p.pk = (p.pk || 0) + 1; PKV++;
      const e = pkStat(L)[cxMap(L)[p.id] ?? p.id]; toast(`🅿️ Parking: ${pkCap(p)} miejsc${e && !e.wj ? ' — dodaj wjazd z ulicy' : ''}`); save(); plotSheet(d.l, p.id); render(); return; }
    case 'pWj': { const L = S.L[d.l], p = L && plots(L).find(x => x.id == d.p), sd = +d.v; if (!p) return; const c = wjCost(d.l, p, sd);
      if (!canL(d.l, c)) { toast(`Za mało ${curOf(d.l)}`); return; }
      for (const q of plots(L)) if (cxIds(L, p.id).has(q.id) && q !== p) delete q.wj; // jeden wjazd na kompleks
      payC(S, curOf(d.l), c); fin(S, 'dz', -c); p.wj = sd; PKV++; toast(`Wjazd z ulicy: ${SD_N[sd]} — droga ${wjLen(p, sd)} m`); save(); plotSheet(d.l, p.id); render(); return; }
    case 'pRot': { const L = S.L[d.l], m = L && cxMain(L, +d.p); if (!m) return; m.rot = ((((m.rot || 0) + +d.v) % 360) + 360) % 360; for (const q of plots(L)) if (cxIds(L, m.id).has(q.id)) delete q.rd; cxLay(L); save(); plotSheet(d.l, +d.p); render(); return; }
    case 'pJs': ui.pjs = ui.pjs === +d.v ? null : +d.v; plotSheet(d.l, +d.p); return;
    case 'pJoin': { // dokup działkę przyklejoną do boku i od razu połącz w kompleks
      const L = S.L[d.l], a = L && plots(L).find(x => x.id == d.p), sz = +d.sz, sd = +d.sd, l = LOC[d.l], c = plotCost(d.l, sz); if (!a) return;
      if (!canOp(d.l)) { toast(opWhy(d.l)); return; }
      if (sdTaken(L, a).has(sd)) { toast('Ten bok jest już zajęty'); return; }
      if (pCount(L, sz) >= PLIM[l.t][sz]) { toast(`Limit działek (${PSZ[sz].n.toLowerCase()}) w: ${l.n}`); return; }
      if (!canL(d.l, c)) { toast(`Za mało ${curOf(d.l)}`); return; }
      const np = { id: S.nid++, sz, lv: 1, la: a.la, lo: a.lo, g: 0, att: { to: a.id, sd } }; plots(L).push(np); cxLay(L);
      const er = spotErr(d.l, np.la, np.lo, rotS(np), cxIds(L, a.id)); if (er) { L.P = plots(L).filter(x => x !== np); toast(er.startsWith('Tu już') ? `Po tej stronie (${SD_N[sd]}) stoi inna działka — wybierz inny bok albo przenieś kompleks` : er); return; }
      if (a.wj === sd) { delete a.wj; toast('Wjazd z ulicy był po tej stronie — ustaw nowy'); } PKV++;
      payC(S, curOf(d.l), c); fin(S, 'dz', -c); ui.pjs = null; addNews(S, `🔗 Dołączono ${pName(np).toLowerCase()} do kompleksu w: ${l.n} (${SD_N[sd]})`); toast(`🔗 ${pName(np)} dołączona — ${SD_N[sd]}`);
      save(); plotSheet(d.l, np.id); render(); return; }
    case 'pLink': { // połącz z działką obok: jej kompleks przykleja się do wybranego boku
      const L = S.L[d.l], a = L && plots(L).find(x => x.id == d.p), b0 = L && plots(L).find(x => x.id == d.v); if (!a || !b0) return;
      const bm = cxMain(L, b0.id), ia = cxIds(L, a.id); if (ia.has(bm.id)) return;
      const tk = sdTaken(L, a), c = Math.cos(a.la * Math.PI / 180), [lx, ly] = rotXY((bm.lo - a.lo) * 111320 * c, -(bm.la - a.la) * 111320, -(a.rot || 0)); // kierunek do sąsiada w układzie działki
      const pref = Math.abs(lx) > Math.abs(ly) ? (lx > 0 ? [1, 2, 0, 3] : [3, 0, 2, 1]) : (ly > 0 ? [2, 1, 3, 0] : [0, 1, 3, 2]), sd = pref.find(x => !tk.has(x)); if (sd == null) { toast('Wszystkie boki tej działki są zajęte'); return; }
      const keep = plots(L).map(q => [q, q.la, q.lo, q.rot, q.att]), ib = cxIds(L, bm.id); bm.att = { to: a.id, sd }; cxLay(L);
      const ids = cxIds(L, a.id); for (const q of plots(L)) if (ids.has(q.id)) { const er = spotErr(d.l, q.la, q.lo, rotS(q), ids); if (er) { for (const [q2, la, lo, rot, att] of keep) { q2.la = la; q2.lo = lo; q2.rot = rot; q2.att = att; } if (!keep.find(k => k[0] === bm)[4]) delete bm.att; toast('Nie ma miejsca, żeby je połączyć — przesuń działki bliżej albo w wolne miejsce'); return; } }
      if (a.wj === sd) delete a.wj; if (bm.wj === (sd + 2) % 4) delete bm.wj; for (const q of plots(L)) if (ib.has(q.id)) delete q.rd; PKV++;
      addNews(S, `🔗 Połączono działki w kompleks: ${LOC[d.l].n} (${ids.size} działki)`); toast(`🔗 Połączono — ${SD_N[sd]}`); save(); plotSheet(d.l, a.id); render(); return; }
    case 'pUnlink': { const L = S.L[d.l], p = L && plots(L).find(x => x.id == d.p); if (!p || !p.att) return; delete p.att; cxLay(L); PKV++; toast('Działka odłączona od kompleksu'); save(); plotSheet(d.l, p.id); render(); return; }
    case 'pGar': {
      const L = S.L[d.l], p = plots(L).find(x => x.id == d.p); if (!p || p.g || pFree(L, p) < 1 || !canL(d.l, garCost(p))) return;
      payC(S, curOf(d.l), garCost(p)); p.g = 1; syncGar(L); ui.garAt = d.l; toast(`Garaż — ${LOC[d.l].n}`);
      if (!$('modal').hidden) { save(); plotSheet(d.l, p.id); render(); return; } break;
    }
    case 'pMag': case 'magUp': {
      const L = S.L[d.l], p = plots(L).find(x => x.id == d.p); if (!p) return;
      const c = a === 'pMag' ? MAGC[p.sz] : magUpCost(p);
      if (a === 'pMag' ? (p.mg || pFree(L, p) < 1) : p.mg >= MAGMAX) return; if (!canL(d.l, c)) return;
      payC(S, curOf(d.l), c); p.mg = (p.mg || 0) + 1; toast(`Magazyn poz. ${p.mg} — ${qty(magCapP(p))} t`);
      if (!$('modal').hidden) { save(); plotSheet(d.l, p.id); render(); return; } break;
    }
    case 'garUp': {
      const L = S.L[d.l], p = plots(L).find(x => x.id == d.p); if (!p || !p.g || p.g >= GARMAX || !canL(d.l, garUpP(p))) return;
      payC(S, curOf(d.l), garUpP(p)); p.g++; syncGar(L); toast(`Garaż poz. ${p.g} — ${garCap(S, d.l)} miejsc w ${LOC[d.l].n}`);
      if (!$('modal').hidden) { save(); plotSheet(d.l, p.id); render(); return; } break;
    }
    case 'pSell': {
      const L = S.L[d.l], i = plots(L).findIndex(x => x.id == d.p); if (i < 0 || pUsed(L, L.P[i])) return;
      earnC(S, curOf(d.l), pVal(d.l, L.P[i])); L.P.splice(i, 1); $('modal').hidden = true; toast('Działka sprzedana'); break;
    }
    case 'build': {
      const def = B[d.b], L = S.L[d.l], p = pickPlot(L, d.b, d.p || ui.plot), cost = def.cost;
      if (!canOp(d.l)) { toast(opWhy(d.l)); return; } if (!canL(d.l, cost)) return;
      if (!p) { toast(`Potrzebna ${PSZ[REQ(d.b)].n.toLowerCase()} działka z wolnym miejscem`); return; }
      const id = S.nid++, b = { id, t: d.b, l: 1, st: '', p: p.id }; b.ww = wkExp(wkCC(d.l)); b.wm = 72; b.nw = S.clock; b.wk = S.tut && S.tut.step < TUT.length ? staffNeed(b) : Math.ceil(staffNeed(b) * .25); // pierwsza ekipa, reszta w rekrutacji
      payC(S, curOf(d.l), cost); L.bld.push(b); toast(`${def.n} — ${pName(p).toLowerCase()}, ${LOC[d.l].n}`);
      if (S.tut && S.tut.step < TUT.length && !S.tut['g' + d.b] && (d.b === 'farma' || d.b === 'mlyn')) { S.tut['g' + d.b] = 1; b.inv = { [d.b === 'farma' ? 'zboze' : 'maka']: d.b === 'farma' ? 4 : 3 }; } // pierwsza partia na start
      break;
    }
    case 'up': {
      const b = S.L[d.l].bld.find(x => x.id == d.id), c = upCost(b); if (b.l >= LVMAX || !canL(d.l, c)) return;
      payC(S, curOf(d.l), c); b.l++; toast(`${B[b.t].n}: poziom ${b.l} — ${uq(capQ(b.t, b.l), mainG(b.t))}/h`); break;
    }
    case 'demo': {
      const L = S.L[d.l], i = L.bld.findIndex(x => x.id == d.id); if (i < 0) return;
      earnC(S, curOf(d.l), bldValue(L.bld[i])); L.bld.splice(i, 1); break;
    }
    case 'veh': {
      const k = VEH[ui.vehK]; if (!k || !ui.garAt || !canL(ui.garAt, k.cost) || garUsed(S, ui.garAt) >= garCap(S, ui.garAt)) return;
      if (VCLS[ui.vehK] > garCls(S, ui.garAt)) { toast(`${k.n} wymaga garażu na ${['małej', 'średniej', 'dużej'][VCLS[ui.vehK]]} działce`); return; }
      const nid = S.nid++; payC(S, curOf(ui.garAt), k.cost); S.veh.push({ id: nid, k: ui.vehK, home: ui.garAt, at: ui.garAt, st: 'idle', from: null, to: null, g: null, q: 0, eta: 0, dur: 1 });
      toast(`${k.n} w garażu: ${LOC[ui.garAt].n} — zatrudnij kierowcę`); save(); render(true); if (ui.noDrv) return; ui.drvFire = null; drvSheet(nid); return;
    }
    case 'sell': {
      const q = qI(d.g, fl((S.L[d.l].inv[d.g] || 0) * +d.f)); const r = q > 0 ? sell(S, d.l, d.g, q) : 0;
      if (r) toast(`Sprzedano ${uq(q, d.g)} ${G[d.g].n} za ${mL(r, d.l)}`); break;
    }
    case 'auto': { const L = S.L[d.l]; L.auto[d.g] = !L.auto[d.g]; if (!L.auto[d.g]) delete L.auto[d.g]; break; }
    case 'buy': {
      const q = Math.max(.001, fl(+ui.buyQ || 1)), c = buy(S, d.l, ui.buyG, q);
      toast(c ? `Kupiono ${uq(q, ui.buyG)} ${G[ui.buyG].n} za ${mL(c, d.l)}` : `Za mało ${curOf(d.l)} — wymień w kantorze`); break;
    }
    case 'port': if (!canL(d.l, PORT_COST) || !canOp(d.l)) return; payC(S, curOf(d.l), PORT_COST); ensureL(S, d.l).port = true; addNews(S, `Port otwarty: ${LOC[d.l].n}`); break;
    case 'ship':
      if (!ui.shipAt || !canL(ui.shipAt, SHIP_COST)) return;
      payC(S, curOf(ui.shipAt), SHIP_COST); S.ships.push({ id: S.nid++, st: 'idle', at: ui.shipAt, to: null, from: null, g: null, q: 0, eta: 0, dur: 1 }); toast('Nowy statek w porcie'); break;
    case 'pqSet': ui.pl = d.v; ui.pq = ''; break;
    case 'goSell': { // z Rynku: od razu „dokąd”
      const st = stById(S.L[d.l], d.src); if (!st) return; const [la, lo] = stPos(d.l, st);
      ui.tab = 'logistyka'; ui.dp = { m: 'send', st: 2, dir: 1, g: d.g, pick: { k: 'st', lid: d.l, id: d.src, la, lo, g: d.g, n: `${st.n} (${LOC[d.l].n})` } }; break;
    }
    case 'offNew': { const og = ui.og; offCreate(og.lid, og.sid, og.g, qI(og.g, +($('ogQ') || {}).value), +($('ogP') || {}).value / rate(curOf(og.lid))); return; }
    case 'offDel': offCancel(d.id); return;
    case 'offGet': case 'ordFill': {
      const o = (a === 'offGet' ? OFF : ORD).find(x => x.id === d.id); if (!o || !LOC[o.lid]) return;
      const la = o.la || LOC[o.lid].la, lo = o.lo || LOC[o.lid].lo; ui.tab = 'logistyka';
      if (a === 'offGet') ui.dp = { m: 'buy', st: 2, dir: 1, g: o.g, pick: { k: 'of', lid: o.lid, id: o.id, la, lo, g: o.g, have: o.left, pr: o.price, n: `👤 ${clean(o.name || '?')} (${LOC[o.lid].n})` } };
      else ui.dp = { m: 'send', st: 0, dir: 1, g: o.g, fixG: true, fixD: { k: 'f', lid: o.lid, id: 'o:' + o.id, la, lo, g: o.g, pr: o.price, n: `${bName(o.bt)}, gracz ${clean(o.name || '?')} (${LOC[o.lid].n})` } };
      break;
    }
    case 'dpNew': $('modal').hidden = true; ui.vsh = null; ui.tab = 'logistyka'; ui.dp = { m: ['buy', 'in'].includes(d.v) ? d.v : 'send', st: 0, dir: 1 }; if (d.id) { ui.dp.vid = d.id; ui.dp.ship = !!d.sh; } if (d.q) { ui.dp.addQ = true; ui.dp.rt = true; } if (d.rt) ui.dp.rt = true; if (ui.snap === 'peek') setSnap('half'); break;
    case 'dpVehLoad': { const sh = !!d.sh, u = uFind(d.id, sh); if (!u || !u.q) return; const [la, lo] = uHere(u);
      ui.tab = 'logistyka'; ui.dp = { m: 'send', st: 2, dir: 1, g: u.g, vid: u.id, ship: sh, pick: { k: 'veh', vid: u.id, ship: sh, lid: u.at, la, lo, g: u.g, have: u.q, n: uName(u, sh) } }; break; }
    case 'dpAfter': if (ui.dp) ui.dp.after = d.v; break;
    case 'dpX': { const gb = ui.dp && ui.dp.grp; ui.dp = null; ui.camT = null; if (gb) { grpSheet(gb.id); return; } break; }
    case 'grpBack': { const gb = ui.dp && ui.dp.grp; ui.dp = null; ui.camT = null; render(true); if (gb) grpSheet(gb.id); return; }
    case 'grpNew': { const vg = S.vg || (S.vg = []), id = S.nid++; vg.push({ id, n: `Grupa ${vg.length + 1}`, vs: [], sch: [{ h0: 0, h1: 0, r: null }] }); ui.grpF = null; save(); grpSheet(id); render(true); return; }
    case 'grpEd': ui.grpDelArm = null; grpSheet(d.id); return;
    case 'drvEd': ui.drvFire = null; drvSheet(d.id); return;
    case 'drvHire': { const u = S.veh.find(v => v.id == d.id); if (!u || drvsOf(S, u).length >= DRV_MAX) return; const c = drvPool(S).find(x => x.id === d.v); if (!c || !katOk(c, u)) return;
      const nd = drvHire(S, u, c); hiredNews(nd, u); if (u.st === 'idle' && u.r) routeNext(S, u, false); save(); drvSheet(u.id); render(false); return; }
    case 'drvFire': { const dd = (S.drv || []).find(x => x.id == d.id); if (!dd) return; if (ui.drvFire !== dd.id) { ui.drvFire = dd.id; drvReopen(); return; }
      drvRelease(S, dd, 'fire'); S.drv = S.drv.filter(x => x !== dd); ui.drvFire = null; addNews(S, `👤 Zwolniono kierowcę ${dd.n} — szuka pracy na praca.xyx`); save(); drvReopen(); render(false); return; }
    case 'drvWset': { const dd = (S.drv || []).find(x => x.id == d.id); if (!dd) return; dd.w = Math.max(minW(dd.cc), +d.v); save(); drvReopen(); render(false); return; }
    case 'drvOne': ui.drvFire = null; drvOne(d.id); return;
    case 'drvRot': { const dd = (S.drv || []).find(x => x.id == d.id); if (!dd) return; dd.rot = !dd.rot; toast(dd.rot ? `🔄 ${dd.n}: rotacja włączona — ${rotTxt(dd)}` : `${dd.n}: rotacja wyłączona`); save();
      if (ui.tab === 'bazar' && $('modal').hidden) break; drvReopen(); render(false); return; }
    case 'drvRotV': { const u = S.veh.find(v => v.id == d.id); if (!u) return; const on = d.v === '1'; drvsOf(S, u).forEach(x => { x.rot = on; }); toast(on ? '🔄 Rotacja włączona dla kierowców tego auta' : 'Rotacja wyłączona'); save(); drvSheet(u.id); render(false); return; }
    case 'drvRotAll': { const on = d.v === '1'; (S.drv || []).forEach(x => { x.rot = on; }); toast(on ? `🔄 Rotacja włączona — następna: dzień ${rotDay(S)}, 6:00` : 'Rotacja wyłączona wszystkim'); break; }
    case 'drvStd': { const u = S.veh.find(v => v.id == d.id); if (!u) return; drvsOf(S, u).sort((a, b) => ((a.sh[0] - 6 + 24) % 24) - ((b.sh[0] - 6 + 24) % 24)).forEach((x, i) => { x.sh = [...SH_STD[Math.min(i, 2)]]; });
      if (u.st === 'idle' && u.r) routeNext(S, u, false); toast('Zmiany ułożone'); save(); drvSheet(u.id); render(false); return; }
    case 'msgAns': msgAns(d.id, d.v); break;
    case 'wkOpen': wkSheet(d.l, d.id); return;
    case 'wkTset': case 'wkWset': case 'wkAg': { const o = ui.wkSh || {}, b = bldOf(o.lid, o.id); if (!b) return;
      if (a === 'wkTset') { b.wt = d.v === '' ? null : Math.max(0, +d.v); wkCut(o.lid, b); } else if (a === 'wkWset') b.ww = Math.max(minW(wkCC(o.lid)), +d.v); else wkAgency(o.lid, b, +d.v);
      save(); wkSheet(o.lid, o.id); render(false); return; }
    case 'toKadry': if (ui.tab !== 'bazar') { ui.tab = 'bazar'; ui.brOpen = Date.now(); } brNav({ s: 'kp', c: d.v || ui.kpC || 'all', err: null, id: d.id != null && d.id !== '' ? +d.id : null }, 650); break;
    case 'kpC': brNav({ s: 'kp', c: d.v, err: null, id: null }, 380); break;
    case 'kpOpen': ui.drvFire = null; if (ui.tab !== 'bazar') { ui.tab = 'bazar'; ui.brOpen = Date.now(); } brNav({ s: 'kp', c: ui.kpC || 'all', err: null, id: +d.id }, 400); break;
    case 'kpList': { const pv = ui.bh && ui.bh[ui.bhi - 1]; if (pv && pv.s === 'kp' && pv.id == null) brBack(); else brNav({ s: 'kp', c: ui.kpC || 'all', err: null, id: null }, 300); break; }
    case 'kpWset': { const dd = (S.drv || []).find(x => x.id == d.id); if (!dd) return; dd.w = Math.max(minW(dd.cc), +d.v); toast(`${dd.n}: ${mL(dd.w, drvLid(dd))}/h`); break; }
    case 'kpRes': { const dd = (S.drv || []).find(x => x.id == d.id); if (!dd) return; drvAssign(S, dd, null); toast(`${dd.n} → rezerwa`); break; }
    case 'kpFire': { const dd = (S.drv || []).find(x => x.id == d.id); if (!dd) return; if (ui.drvFire !== dd.id) { ui.drvFire = dd.id; break; }
      drvRelease(S, dd, 'fire'); S.drv = S.drv.filter(x => x !== dd); ui.drvFire = null; addNews(S, `👤 Zwolniono kierowcę ${dd.n} — szuka pracy na praca.xyx`); toast(`Zwolniono: ${dd.n}`); brNav({ s: 'kp', c: ui.kpC || 'all', err: null, id: null }, 300); break; }
    case 'kpRaise': { const p = +d.v; if (ui.bzArm !== 'raise' + p) { ui.bzArm = 'raise' + p; break; } ui.bzArm = null; for (const dd of S.drv || []) dd.w *= 1 + p / 100; addNews(S, `💰 Podwyżka dla wszystkich kierowców: +${p}%`); toast(`Podwyżka +${p}% dla ${(S.drv || []).length} ${pl((S.drv || []).length, 'osoby', 'osób', 'osób')}`); break; }
    case 'drvPick': ui.drvFire = null; drvPick(d.id); return;
    case 'drvPickV': ui.drvFire = null; drvPickV(d.id); return;
    case 'drvSet': { const dd = (S.drv || []).find(x => x.id == d.id); if (!dd) return; const u = d.v !== '' && d.v != null ? S.veh.find(v => v.id == d.v) : null, e = drvAssign(S, dd, u); if (e) { toast(e); return; }
      toast(u ? `${dd.n} → ${uName(u, false)}` : `${dd.n} → rezerwa`); save(); const k = ui.drvSh && ui.drvSh.k; if (k === 'p' || k === 'pv') $('modal').hidden = true; else drvReopen(); render(false); return; }
    case 'drvAuto': { const n = drvAutoAssign(S); toast(n ? `Przydzielono ${n} ${pl(n, 'kierowcę', 'kierowców', 'kierowców')}` : 'Brak pasujących kierowców w rezerwie'); break; }
    case 'toPraca': if (ui.tab !== 'bazar') { ui.tab = 'bazar'; ui.brOpen = Date.now(); } brNav({ s: 'pr', c: d.v || 'all', err: null }, 650); break;
    case 'toDrv': ui.tab = 'logistyka'; ui.lsub = 'drv'; ui.dp = null; $('view').scrollTop = 0; break;
    case 'lsub': ui.lsub = d.v; $('view').scrollTop = 0; break;
    case 'vOpen': vSheet(d.k, d.id); return;
    case 'msub': ui.msub = d.v; $('view').scrollTop = 0; break;
    case 'bOpen': bSheet(d.l, d.id); return;
    case 'psub': ui.psub = d.v; $('view').scrollTop = 0; break;
    case 'pfl': ui.pfl = d.v; break;
    case 'zlNew': zlNewSheet(); return;
    case 'zlT': ui.zlT = d.v; zlNewSheet(); return;
    case 'vflt': ui.vflt = ui.vflt === d.v ? '' : d.v; break;
    case 'vgar': ui.vgar = d.v; break;
    case 'prC': brNav({ s: 'pr', c: d.v, err: null }, 380); break;
    case 'prMore': ui.prMore = (ui.prMore || 1) + 1; break;
    case 'prOpen': ui.cv = null; cvOpen(d.id, d.s); return;
    case 'cvWset': if (ui.cv) { ui.cv.w = d.v; cvOpen(ui.cv.id, ui.cv.s); } return;
    case 'cvHire': { const N = ui.cv; if (!N) return; const c = cvFind(N.id, N.s); if (!c) { $('modal').hidden = true; return; }
      const u = N.vid ? S.veh.find(v => v.id == N.vid) : null, cc = u && LOC[u.home] ? LOC[u.home].cc : c.cc, w = N.w != null ? (+String(N.w).replace(',', '.') || 0) / rate(curOfCC(cc)) : askIn(c, cc), sh = [N.h0, (N.h0 + N.len) % 24];
      if (w < minW(cc) - 1e-9 || w < askIn(c, cc) * .9) return; if (u && (!katOk(c, u) || drvsOf(S, u).length >= DRV_MAX)) return;
      if (c.src === 'pl') { prHire(c, u, { w, sh }); return; }
      const nd = drvHire(S, u, c, { w, sh }); hiredNews(nd, u); if (u && u.st === 'idle' && u.r) routeNext(S, u, false); ui.cv = null; $('modal').hidden = true; break; }
    case 'jobNew': ui.jb = ui.jb || {}; jobNewSheet(); return;
    case 'jobPost': jobPost(); return;
    case 'jbKat': ui.jb.kat = d.v; jobNewSheet(); return;
    case 'jbWset': ui.jb.w = d.v; jobNewSheet(); return;
    case 'jbAuto': ui.jb.auto = +d.v; jobNewSheet(); return;
    case 'jobEnd': { const a = (S.jobs || []).find(x => x.id == d.id); if (!a) return; if (ui.bzArm !== 'j' + a.id) { ui.bzArm = 'j' + a.id; break; } ui.bzArm = null; a.st = 'end'; a.until = Math.min(a.until ?? S.clock, S.clock); a.apps = []; toast('Ogłoszenie zakończone'); break; }
    case 'jobAcc': jobAcc(d.id, d.v); $('modal').hidden = true; break;
    case 'jobRej': { const a = (S.jobs || []).find(x => x.id == d.id); if (a) a.apps = (a.apps || []).filter(c => c.id !== d.v); $('modal').hidden = true; toast('Zgłoszenie odrzucone'); break; }
    case 'grpF': ui.grpF = d.v || null; grpSheet(ui.grpEd); return;
    case 'grpTog': case 'grpAll': case 'grpNone': { const gr = (S.vg || []).find(x => x.id == d.id); if (!gr) return;
      const ids = d.a === 'grpTog' ? [+d.v] : S.veh.filter(u => u.home === d.v).map(u => u.id); let skip = 0;
      for (const vid of ids) { const u = S.veh.find(v => v.id === vid); if (!u) continue; const on = gr.vs.includes(vid), add = d.a === 'grpAll' || (d.a === 'grpTog' && !on), og = grpOf(u);
        if (add && !on && og && og !== gr) { skip++; continue; } // jeden pojazd — jedna grupa
        if (add && !on) { delete u.rNext; if (u.r) { rqSet(u, null); u.wait = ''; } gr.vs.push(vid); }
        else if (!add && on) { gr.vs = gr.vs.filter(x => x !== vid); delete u.rNext; if (u.r && u.r.grp === gr.id) rqSet(u, null); } }
      if (skip) toast(`Pominięto ${skip} ${pl(skip, 'pojazd', 'pojazdy', 'pojazdów')} z innych grup — pojazd może być tylko w jednej grupie`);
      grpTick(S); save();
      const el = d.a === 'grpTog' && document.querySelector(`.grpV [data-a=grpTog][data-v="${d.v}"]`);
      if (el) { const on = gr.vs.includes(+d.v), ck = el.querySelector('.ck'), c = $('grpCnt'); el.classList.toggle('on', on); if (ck) ck.textContent = on ? '✓' : ''; if (c) c.textContent = gr.vs.length; render(false); return; } // tylko ten wiersz
      grpSheet(gr.id); render(false); return; }
    case 'grpRt': { const gr = (S.vg || []).find(x => x.id == d.id); if (!gr) return; if (!gr.vs.length) { toast('Najpierw dodaj pojazdy do grupy'); return; }
      $('modal').hidden = true; ui.tab = 'logistyka'; ui.dp = { m: ['buy', 'in'].includes(d.v) ? d.v : 'send', st: 0, dir: 1, rt: true, grp: { id: gr.id, i: +d.i, add: !!d.q } }; if (ui.snap === 'peek') setSnap('half'); break; }
    case 'dpGrpSave': { const P = dpPlan(), dg = ui.dp && ui.dp.grp, gr = dg && (S.vg || []).find(x => x.id === dg.id); if (!P || !gr || !gr.sch[dg.i] || !(P.q > 0)) return;
      if (iqOn(ui.dp) && !(ui.dp.iqX > 0)) { toast('Ustaw, ile przywieźć'); return; }
      const t = { pk: P.pick, dr: P.drop, g: P.g, wantT: P.q >= P.mx - 1e-9 ? 0 : P.q * G[P.g].w, full: !!(ui.dp.full && P.pick.k === 'st'), auto: rAuto(P.drop, P.g, ui.dp), after: ui.dp.after || 'best', rt2: P.r1 ? { km: P.r1.km, s: P.r1.s } : null };
      { const iq = iqNew(P, ui.dp, { gr: gr.id }); if (iq) t.iq = iq; }
      const x = gr.sch[dg.i], n0 = slotRq(x).length; slotSet(x, dg.add ? [...slotRq(x), t] : [t]);
      if (P.pp && P.dp) rtRev(P.pp, P.dp);
      ui.dp = null; ui.camT = null; grpTick(S); save(); toast(dg.add && n0 ? `Grupa „${gr.n}”: zlecenie ${n0 + 1} dodane — pojazdy robią je po kolei` : `Grupa „${gr.n}”: trasa zapisana`); render(true); grpSheet(gr.id); return; }
    case 'grpRqDel': { const gr = (S.vg || []).find(x => x.id == d.id), x = gr && gr.sch[+d.i]; if (!x) return; slotSet(x, slotRq(x).filter((_, j) => j !== +d.v)); grpTick(S); save(); grpSheet(gr.id); render(false); return; }
    case 'grpAfter': { const gr = (S.vg || []).find(x => x.id == d.id), x = gr && gr.sch[+d.i]; if (!x || !x.r) return; x.r.after = d.v; grpTick(S); save(); grpSheet(gr.id); return; }
    case 'grpWAdd': { const gr = (S.vg || []).find(x => x.id == d.id); if (!gr) return; const last = gr.sch[gr.sch.length - 1];
      if (last.h0 === last.h1) { last.h0 = 6; last.h1 = 14; gr.sch.push({ h0: 14, h1: 22, r: null }); } else gr.sch.push({ h0: last.h1 % 24, h1: (last.h1 + 8) % 24, r: null });
      grpTick(S); save(); grpSheet(gr.id); return; }
    case 'grpWDel': { const gr = (S.vg || []).find(x => x.id == d.id); if (!gr || gr.sch.length < 2) return; gr.sch.splice(+d.i, 1); grpTick(S); save(); grpSheet(gr.id); render(true); return; }
    case 'grpDel': { const gr = (S.vg || []).find(x => x.id == d.id); if (!gr) return; if (ui.grpDelArm !== gr.id) { ui.grpDelArm = gr.id; grpSheet(gr.id); return; }
      for (const vid of gr.vs) { const u = S.veh.find(v => v.id === vid); if (u) { delete u.rNext; if (u.r && u.r.grp === gr.id) rqSet(u, null); u.wait = ''; } }
      S.vg = S.vg.filter(x => x !== gr); ui.grpDelArm = null; $('modal').hidden = true; save(); toast('Grupa usunięta — pojazdy dokończą bieżące kursy'); break; }
    case 'dpStep': { const v = +d.v; if (!ui.dp || v > ui.dp.st) return; ui.dp.dir = v < ui.dp.st ? -1 : 1; ui.dp.st = v; break; }
    case 'dpDep': if (ui.dp) ui.dp.dep = d.v; break;
    case 'dpIq': if (ui.dp && ui.dp.iqM !== d.v) { ui.dp.iqM = d.v; ui.dp.iqX = 0; } break;
    case 'dpIqK': { const P = dpPlan(); if (P && ui.dp) ui.dp.iqX = fl(P.mx * +d.v); break; }
    case 'dpIqH': if (ui.dp) ui.dp.iqX = +d.v; break;
    case 'dpG': { const dp = ui.dp; if (!dp) return; dp.g = d.g; dp.q = undefined; dp.dir = 1;
      if (dp.m === 'send') { dp.drop = dp.fixD || null; dp.st = dp.fixD && dpU() ? 3 : 2; } else if (dp.m === 'in') { dp.pick = null; dp.st = 2; } else { dp.pick = null; dp.drop = null; dp.st = 1; } break; }
    case 'dpVeh': { const dp = ui.dp; if (!dp) return; dp.vid = d.id; dp.ship = !!d.sh; if (!dp.fixD && dp.m !== 'in') dp.drop = null; break; }
    case 'dpSel': { const dp = ui.dp, x = dp && (ui.dpPts || [])[+d.i]; if (!x) return; dp.dir = 1; dp.q = undefined;
      if (dp.m === 'send' && dp.st === 0) {
        dp.pick = spec(x);
        if (x.k === 'veh') { dp.g = x.g; dp.vid = x.vid; dp.ship = x.ship; dp.st = 2; }
        else { const gs = x.gs.map(([g]) => g); if (dp.fixG && gs.includes(dp.g)) dp.st = 2; else if (gs.length === 1) { dp.g = gs[0]; dp.st = 2; } else { if (!gs.includes(dp.g)) dp.g = null; dp.st = 1; } }
        if (dp.st === 2 && dp.fixD) { dp.drop = dp.fixD; if (dpU()) dp.st = 3; }
      } else if (dp.m === 'buy' && dp.st === 1) { dp.pick = spec(x); dp.drop = null; dp.st = 2; }
      else if (dp.m === 'in' && dp.st === 0) { if (!sameSp(dp.drop || {}, x)) { dp.g = null; dp.dep = null; } dp.drop = spec(x); dp.pick = null; dp.st = 1; }
      else if (dp.m === 'in' && dp.st === 2) { dp.pick = spec(x); dp.st = 3; }
      else if (dp.st === 2) { dp.drop = spec(x); dp.st = 3; }
      else return;
      break; }
    case 'dpGarage': ui.dp = null; ui.tab = 'logistyka'; (ui.open || (ui.open = {})).gar = true; setTimeout(() => { const e = document.querySelector('details[data-k=gar]'); if (e) e.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 150); break;
    case 'dpGo': { const P = dpPlan(); if (!P || !P.ready || !(P.q > 0)) return;
      const btn = document.querySelector('[data-a=dpGo]'); if (btn) { btn.classList.add('launch'); btn.disabled = true; }
      setTimeout(dpLaunch, RM ? 0 : 650); return; }
    case 'garSel': ui.garAt = d.v; break;
    case 'vUpS': ui.sellV = null; vehSheet(d.id); return;
    case 'fsub': ui.fsub = d.v; $('view').scrollTop = 0; break;
    case 'lk': ui.lk = d.v; ui.la = null; break;
    case 'lcc': ui.lcc = d.v; ui.la = null; break;
    case 'loanTake': { const cc = myCCs(S).includes(ui.lcc) ? ui.lcc : LOC[S.hl].cc, k = LOAN[ui.lk] ? ui.lk : 'rat';
      if (loanTake(S, k, cc, Math.min(ui.la || 0, loanMax(S, k)))) { toast(`🏦 Kredyt przyznany — ${mL(ui.la, ccLid(S, cc))}`); ui.la = null; } else toast('Bank odmówił — za wysoka kwota'); break; }
    case 'loanPay': { const l = (S.loans || []).find(x => x.id == d.id); if (!l) return; if (!loanClose(S, l)) { toast(`Za mało ${curOf(l.lid)}`); return; } ui.lp = null; toast('Kredyt spłacony'); break; }
    case 'lpOpen': ui.lp = ui.lp == d.id ? null : +d.id; ui.lpv = 0; break;
    case 'lpSet': { const l = (S.loans || []).find(x => x.id == d.id); if (!l) return; const c = curOf(l.lid), mx = Math.min(l.left, wal(S, c) / rate(c)); ui.lpv = d.v === 'max' ? mx : Math.min(mx, +d.v * l.tot / l.days + (l.pen || 0)); break; }
    case 'lpGo': { const l = (S.loans || []).find(x => x.id == d.id); if (!l) return; if (loanPart(S, l, ui.lpv || 0)) { toast('Wpłacono na kredyt'); ui.lpv = 0; if (!S.loans.includes(l)) ui.lp = null; } break; }
    case 'grApply': grantApply(S, d.p, d.l, d.id); break;
    case 'aucBuy': aucBuy(d.id); return;
    case 'toBz': ui.tab = 'bazar'; ui.bzC = 'all'; $('view').scrollTop = 0; break;
    case 'bzSite': case 'brTab': { const k = BR_K.includes(d.v) ? d.v : 'bz'; if (brCur() === k) { $('view').scrollTop = 0; break; } brNav({ s: k, c: ui[brSite(k).k] || 'all', err: null }, 600); break; }
    case 'brBack': brBack(); break;
    case 'accGo': accGo(d.v); break;
    case 'lgGo': lgGo(d.v); break;
    case 'lgOut': lgOut(d.v); break;
    case 'brFwd': if (ui.bh && ui.bhi < ui.bh.length - 1) { ui.bhi++; brApply(ui.bh[ui.bhi]); brLoad(320); $('view').scrollTop = 0; } break;
    case 'brReload': ui.poolK = null; ui.ktAiK = null; brLoad(650); break;
    case 'brStop': clearTimeout(ui.brT); ui.brL = null; ui.brDone = Date.now(); break;
    case 'brHome': brNav({ s: 'home', c: null, err: null }, 450); break;
    case 'ktSite': if (ui.tab !== 'bazar') { ui.tab = 'bazar'; ui.brOpen = Date.now(); } brNav({ s: 'kt', c: 'all', err: null }, 650); break;
    case 'ktC': brNav({ s: 'kt', c: d.v, err: null }, 380); break;
    case 'ktMore': ui.ktMore = (ui.ktMore || 1) + 1; break;
    case 'ktOpen': ui.bzArm = null; ktOpen(d.id, d.s); return;
    case 'ctAcc2': if (ui.bzArm !== d.id) { ui.bzArm = d.id; ktOpen(d.id, 'ai'); return; } ui.bzArm = null; act('ctAcc', { id: d.id }); $('modal').hidden = true; return;
    case 'ktAcc': if (ui.bzArm !== d.id) { ui.bzArm = d.id; ktOpen(d.id, 'pl'); return; } ktAcc(d.id); return;
    case 'ktNew': xkChoose(); return;
    case 'ktNewP': if (!USER || !DB) { toast('Kontrakty graczy działają po zalogowaniu'); return; } ui.ktN = {}; ktNewSheet(); return;
    case 'xkNew': ui.xkN = xkNDef(d.v); xkNewSheet(); return;
    case 'xkDl': if (ui.xkN) { ui.xkN.dl = d.v; xkNewSheet(); } return;
    case 'xkPost': xkPost(); return;
    case 'xkList': ui.tab = 'magazyn'; ui.msub = 'kt'; $('view').scrollTop = 0; break;
    case 'wcOpen': wcSheet(); return;
    case 'crAll': ui.crAll = !ui.crAll; break;
    case 'aidSub': case 'aidLoan': if (aidTake(a === 'aidSub' ? 'sub' : 'loan')) { toast(a === 'aidSub' ? '🏛️ Państwo dopłaca 40% pensji' : '🏛️ Kredyt kryzysowy na koncie'); wcSheet(); } break;
    case 'wcK': ui.wcK = +d.v; wcSheet(); return;
    case 'wcGo': { const k = ui.wcK ?? .1; if (wcApply(k)) { toast(`✂️ Płace obniżone o ${Math.round(k * 100)}%`); wcSheet(); } break; }
    case 'wcRest': if (S.wcut && S.wcut.st !== 'done') { wcRestore(); toast('🤝 Płace przywrócone'); if (!$('modal').hidden && $('modal').querySelector('.wcS')) wcSheet(); } break;
    case 'xkOpen': ui.xkArm = null; xkPage(d.id); return;
    case 'xkTk': { const x = (S.xk || []).find(y => y.id === d.id); if (!x || !x.deal) return; x.deal.tk = d.v; if (d.v === 'fix' && !x.deal.tkq) x.deal.tkq = x.deal.q * 2; xkPageRef(); break; }
    case 'xkDel': { const x = (S.xk || []).find(y => y.id === d.id); if (!x || x.st !== 'open') return; if (ui.xkArm !== d.id) { ui.xkArm = d.id; xkPage(d.id); return; } ui.xkArm = null;
      x.st = 'end'; x.te = S.clock; for (const b of x.bids) if (b.st === 'talk') { b.st = 'gone'; b.due = null; xkSay(b, 'sys', 'Oferta wycofana.'); } if (x.doc) { ktSettle(x.doc); x.doc = null; } toast('Oferta wycofana'); xkPage(d.id); break; }
    case 'xkDrop': { const x = (S.xk || []).find(y => y.id === d.id); if (!x || x.st !== 'on') return; if (ui.xkArm !== d.id) { ui.xkArm = d.id; xkPage(d.id); return; } ui.xkArm = null;
      const D = x.deal, pen = xkPen(x); payC(S, curOf(x.lid), pen); fin(S, 'kary', -pen); for (let i = 0; i < D.n; i++) { if (!D.b[i] || D.b[i].st === 'wait') D.b[i] = { st: 'cut' }; }
      addNews(S, `✂️ Zerwano umowę z ${D.fn} — kara ${mL(pen, x.lid)}`); toast(`Umowa zerwana — kara ${mL(pen, x.lid)}`); xkRun(S, x); xkPage(d.id); break; }
    case 'xcOpen': { ui.xc = [d.id, d.b]; ui.xp = d.id; ui.xfo = false; ui.xf = null; const m = $('modal'); if (!m.querySelector('.xcS')) m.innerHTML = ''; xcSheet(); break; }
    case 'xcAcc': { const [x, b] = xcCur(); if (!b || !b.o || b.st !== 'talk' || b.due || x.st !== 'open') return; xkSay(b, 'me', `Przyjmuję Waszą ofertę: ${xkTT(x, b.o)}`); xkDeal(S, x, b, b.o); ui.xfo = false; xcSheet(); break; }
    case 'xcFo': { const [x, b] = xcCur(); if (!b) return; ui.xfo = !ui.xfo; if (ui.xfo) { const o = b.o || b.my || x.o; ui.xf = { pv: String(+(xkRound(o.p, x.lid) * rate(curOf(x.lid))).toFixed(2)), q: String(o.q), n: o.n, ev: o.ev, d0: o.d0, dl: o.dl, m: o.m || 'auto' }; } xcSheet(); return; }
    case 'xfP': { const [x] = xcCur(); if (!x || !ui.xf) return; ui.xf.pv = String(+(+d.v * rate(curOf(x.lid))).toFixed(2)); xcSheet(); return; }
    case 'xfDl': if (ui.xf) { ui.xf.dl = d.v; xcSheet(); } return;
    case 'xcSend': { const [x, b] = xcCur(); if (!b || b.st !== 'talk' || b.due || !ui.xf || x.st !== 'open') return; const o = xfO(x); if (!(o.p > 0) || !(o.q >= qMin(x.g))) { toast('Podaj cenę i ilość'); return; }
      b.my = o; xkSay(b, 'me', `Proponuję: ${xkTT(x, o)}`, o, 'me'); b.due = S.clock + xr(5, 13) * 1000; b.pend = 'ans'; ui.xfo = false; xcSheet(); break; }
    case 'xcEnd': { const [x, b] = xcCur(); if (!b || b.st !== 'talk') return; b.st = 'gone'; b.due = null; xkSay(b, 'me', 'Dziękuję, rezygnuję z rozmowy.'); xcSheet(); break; }
    case 'ktPost': ktPost(); return;
    case 'ktDel': if (ui.bzArm !== d.id) { ui.bzArm = d.id; ktOpen(d.id, 'post'); return; } ui.bzArm = null; $('modal').hidden = true; ktSettle(d.id); return;
    case 'bzC': brNav({ s: 'bz', c: d.v, err: null }, 380); break;
    case 'bzOpen': ui.bzArm = null; bzOpen(d.id, d.s); return;
    case 'bzFav': { const f = S.bzFav || (S.bzFav = {}); if (f[d.id]) delete f[d.id]; else f[d.id] = 1; save(); if (d.m) bzOpen(d.id, ui.bzOpen && ui.bzOpen.s); render(true); return; }
    case 'bzNew': if (!USER || !DB) { toast('Ogłoszenia działają po zalogowaniu'); return; } ui.bzN = { k: 'veh' }; bzNewSheet(); return;
    case 'bzNk': ui.bzN = { k: d.v }; bzNewSheet(); return;
    case 'bzNi': { const N = ui.bzN; if (!N) return; N.id = d.v; const x = bzMine()[N.k].find(y => y.key === d.v); if (x) N.pr = String(Math.round(bzEst(x) * rate(curOf(x.lid)))); bzNewSheet(); return; }
    case 'bzPr': { const N = ui.bzN, x = N && bzMine()[N.k].find(y => y.key === N.id); if (!x) return; N.desc = $('bzDesc') ? $('bzDesc').value : N.desc; N.pr = String(Math.round(bzEst(x) * +d.v * rate(curOf(x.lid)))); bzNewSheet(); return; }
    case 'bzGo': bzPost(); return;
    case 'bzBuy': if (ui.bzArm !== d.id) { ui.bzArm = d.id; bzOpen(d.id, 'bz'); return; } bzBuy(d.id); return;
    case 'bzAi': if (ui.bzArm !== d.id) { ui.bzArm = d.id; bzOpen(d.id, 'ai'); return; } aiBuy(d.id); return;
    case 'bzAuc': if (ui.bzArm !== d.id) { ui.bzArm = d.id; bzOpen(d.id, 'auc'); return; } ui.bzArm = null; aucBuy(d.id); return;
    case 'bzDel': if (ui.bzArm !== d.id) { ui.bzArm = d.id; bzOpen(d.id, 'bz'); return; } bzCancel(d.id); return;
    case 'vSellNo': ui.sellV = null; vehSheet(d.id); return;
    case 'vSell': {
      const u = S.veh.find(x => x.id == d.id); if (!u || u.st !== 'idle' || u.pend || u.q > 0) return;
      if (ui.sellV != u.id) { ui.sellV = u.id; vehSheet(u.id); return; } // pierwsze dotknięcie — potwierdzenie
      const p = vSellP(u), lid = u.at; ui.sellV = null;
      S.veh = S.veh.filter(x => x !== u); earnC(S, curOf(lid), p);
      addNews(S, `Sprzedano: ${uName(u, false)} za ${mL(p, lid)}`); toast(`Sprzedano ${uName(u, false)} — ${mL(p, lid)}`);
      $('modal').hidden = true; break;
    }
    case 'vUp': {
      const u = S.veh.find(x => x.id == d.id); if (!u || u.st !== 'idle' || u.pend || vLv(u) >= VUP.length) return;
      const c = vUpCost(u); if (!canL(u.at, c)) { toast(`Za mało ${curOf(u.at)}`); return; }
      const oc = uCap(u, false); payC(S, curOf(u.at), c); u.lv = vLv(u) + 1;
      if (u.r && G[u.r.g] && (u.r.want || 0) >= oc / G[u.r.g].w - 1e-6) u.r.want = uCap(u, false) / G[u.r.g].w; // trasa wozi pełny ładunek
      toast(`${uName(u, false)}: ${vUp(u).n.toLowerCase()} — ładowność ${String(uCap(u, false)).replace('.', ',')} t`);
      save(); vehSheet(u.id); render(true); return;
    }
    case 'vehSel': ui.vehK = d.v; break;
    case 'shipSel': ui.shipAt = d.v; break;
    case 'theme': setTheme(d.v); save(); settings(); render(true); return;
    case 'rtEd': ui.rtEd = ui.rtEd === d.k + d.id ? null : d.k + d.id; break;
    case 'rtAfter': { const ship = d.k === 'sf', u = (ship ? S.ships : S.veh).find(x => x.id == d.id); if (!u || !u.r) return; u.r.after = d.v; if (d.v !== 'mag') delete u.r.mag;
      if (u.st === 'idle' && !u.pend) { u.wait = ''; routeNext(S, u, ship); } break; }
    case 'rqDel': { const u = (d.k === 'sf' ? S.ships : S.veh).find(x => x.id == d.id); if (!u) return; const a = uRq(u), j = +d.v, t = a[j]; if (!t) return;
      const cur = u.r, rest = a.filter((_, i) => i !== j); rqSet(u, rest);
      if (rest.length > 1) { const ci = cur === t ? (j - 1 + rest.length) % rest.length : rest.indexOf(cur); u.rqi = ci; u.r = cur === t ? rest[(ci + 1) % rest.length] : cur; }
      if (u.st === 'idle' && !u.pend && !(u.q > 0)) { u.wait = ''; if (u.r) routeNext(S, u, d.k === 'sf'); }
      save(); toast(rest.length ? `Zlecenie usunięte — zostało ${rest.length}` : 'Ostatnie zlecenie usunięte — pojazd dokończy bieżący kurs'); break; }
    case 'rtStop': { const u0 = (d.k === 'sf' ? S.ships : S.veh).find(x => x.id == d.id); if (u0 && d.k !== 'sf') grpDrop(S, u0); }
    case 'rtStop2': { const u = (d.k === 'sf' ? S.ships : S.veh).find(x => x.id == d.id); if (u) { rqSet(u, null); u.wait = ''; toast('Trasa zakończona — pojazd dokończy bieżący kurs'); } break; }
    case 'vFocus': { const u = (d.k === 'sf' ? S.ships : S.veh).find(x => x.id == d.id); if (!u) return; ui.flyV = uPos(u); ui.tab = 'logistyka'; if (ui.snap === 'full') setSnap('half'); break; }
    case 'ctAcc': {
      const lid = d.id.split('#')[0], o = offersOf(lid).find(x => x.id === d.id); if (!o) return;
      S.ct = S.ct || []; if (S.ct.filter(c => c.st === 'on').length >= CT_MAX) { toast(`Najwyżej ${CT_MAX} kontraktów naraz`); return; } if (S.ct.some(c => c.id === o.id)) return;
      S.ct.push({ ...o, t0: S.clock, done: {}, st: 'on', ck: 0 }); toast(`Kontrakt: ${o.fn} — ${uq(o.per, o.g)} ${G[o.g].n} dziennie · zielony punkt na mapie`); break;
    }
    case 'ctGrp': ctGrpSheet(d.id); return;
    case 'ctGrpGo': { const c = (S.ct || []).find(x => x.id === d.id && x.st === 'on'), fd = c && ctDrop(c), gr = (S.vg || []).find(x => x.id == d.g), x = gr && gr.sch[+d.i]; if (!fd || !x) return;
      if (!gr.vs.length) { toast('Najpierw dodaj pojazdy do grupy'); return; }
      $('modal').hidden = true; ui.tab = 'logistyka'; ui.dp = { m: 'send', st: 0, dir: 1, g: c.g, fixG: true, fixD: fd, ct: c.id, rt: true, grp: { id: gr.id, i: +d.i, add: slotRq(x).length > 0 } }; if (ui.snap === 'peek') setSnap('half'); break; }
    case 'ctSend': { // dostawa na kontrakt: od razu cel i towar, wybierasz tylko skąd
      const c = (S.ct || []).find(x => x.id === d.id && x.st === 'on'), fd = c && ctDrop(c); if (!fd) return;
      $('modal').hidden = true; const gk = ui.dp && ui.dp.grp; ui.tab = 'logistyka'; ui.dp = { m: 'send', st: 0, dir: 1, g: c.g, fixG: true, fixD: fd, ct: c.id, ...(gk ? { grp: gk, rt: true } : {}) }; if (ui.snap === 'peek') setSnap('half'); break;
    }
    case 'ctDrop': {
      const c = (S.ct || []).find(x => x.id === d.id); if (!c) return;
      if (c.kind === 'p') { if (DB) DB.collection('kontrakty').doc(c.doc).update({ st: 'end', ts: Date.now() }).catch(() => {}); c.st = 'end'; ctFree(S, c); toast('Kontrakt gracza oddany — reszta pieniędzy wraca do zleceniodawcy'); break; }
      const pen = Math.max(0, c.days - (c.ck || 0)) * c.per * c.price * .1; payC(S, curOf(c.lid), pen); fin(S, 'kary', -pen); c.st = 'end'; ctFree(S, c); toast(`Kontrakt zerwany — kara ${mL(pen, c.lid)}`); break;
    }
    case 'bPw': { const b = S.L[d.l].bld.find(x => x.id == d.id); if (!b) return; b.pw = +d.v; toast(`${B[b.t].n}: moc ${Math.round(b.pw * 100)}%`); break; }
    case 'bAuto': { const b = S.L[d.l].bld.find(x => x.id == d.id); if (!b) return; b.auto = b.auto === false; toast(b.auto ? `${B[b.t].n}: produkcja pod zbyt — zwalnia, gdy towar nie schodzi` : `${B[b.t].n}: pełna produkcja, nadwyżka idzie do magazynu`); break; }
    case 'bOff': { const b = S.L[d.l].bld.find(x => x.id == d.id); if (!b) return; b.off = !b.off; b.st = b.off ? 'Zatrzymany' : ''; toast(`${B[b.t].n}: ${b.off ? 'produkcja zatrzymana' : 'produkcja wznowiona'}`);
      if (!$('modal').hidden && d.p) { save(); plotSheet(d.l, d.p); render(); return; } break; }
    case 'ordOpen': ordSheet(d.l, d.id); return;
    case 'ordNew': { const g = d.g, pr = +($('ordP_' + g) || {}).value, q = qI(g, +($('ordQ_' + g) || {}).value); ordCreate(d.l, d.id, g, pr / rate(curOf(d.l)), q); return; }
    case 'ordDel': ordCancel(d.id, d.l, d.b); return;
    case 'perk': { const c = S.perk[d.k] + 1; if (S.pp < c || S.perk[d.k] >= 10) return; S.pp -= c; S.perk[d.k]++; break; }
    case 'settings': ui.resetArm = false; ui.fbMine = false; settings(); return;
    case 'close': $('modal').hidden = true; return;
    case 'name': { const v = $('nm').value.trim().slice(0, 24), c = $('ceo').value.trim().slice(0, 20); if (v) S.name = v; S.ceo = c; $('modal').hidden = true; break; }
    case 'tutAgain': S.tut.step = 0; ui.tab = 'firma'; $('modal').hidden = true; break;
    case 'tutNext': { const st = TUT[S.tut.step]; if (st && st.fin && !S.tut.rew) { S.tut.rew = true; earnC(S, homeCur(), 500000); toast(`+${mH(500000)} za samouczek`); } S.tut.step++; break; }
    case 'tutSkip': S.tut.step = TUT.length; break;
    case 'wzSet':
      if (d.k === 'hq') { wz.hq = d.v; wz.hl = ''; wz.cc = ''; wz.rg = null; wz.lvl = 'ctry'; wz.q = ''; }
      else wz[d.k] = d.k === 'diff' ? +d.v : d.k === 'tut' ? d.v === '1' : d.v;
      renderWiz(); return;
    case 'wzCc': {
      wz.cc = d.v; wz.rg = null; wz.q = '';
      const regs = new Set(BYC[wz.hq].filter(l => l.cc === d.v && l.rg >= 0).map(l => l.rg));
      wz.lvl = regs.size > 1 ? 'reg' : 'loc'; if (regs.size === 1) wz.rg = [...regs][0];
      renderWiz(); $('wiz').scrollTo(0, 0); return;
    }
    case 'wzRg': wz.rg = +d.v; wz.lvl = 'loc'; wz.q = ''; renderWiz(); $('wiz').scrollTo(0, 0); return;
    case 'wzLvl': wz.lvl = d.v; wz.q = ''; if (d.v === 'ctry') { wz.cc = ''; wz.rg = null; } if (d.v === 'reg') wz.rg = null; renderWiz(); return;
    case 'wzBack': wz.step = Math.max(0, wz.step - 1); renderWiz(); return;
    case 'wzNext':
      if (wz.step === 0) {
        wz.ceo = wz.ceo.trim(); wz.name = wz.name.trim();
        if (!wz.ceo || !wz.name) { $('wzErr').textContent = 'Wpisz imię prezesa i nazwę firmy.'; return; }
      }
      if (wz.step === 1 && !LOC[wz.hl]) { toast('Wybierz miejscowość startową'); return; }
      if (wz.step < 3) { wz.step++; renderWiz(); $('wiz').scrollTo(0, 0); return; }
      S = newState({ done: true, ceo: wz.ceo, name: wz.name, hl: wz.hl, color: wz.color, diff: wz.diff, tut: wz.tut }); registerCustom(S); ui.z = {};
      ui.bl = ui.ml = S.hl; ui.bc = S.hq; ui.tab = 'firma'; acc = 0; prev = performance.now(); renderWiz(); break;
    case 'reset':
      if (!ui.resetArm) { ui.resetArm = true; settings(); return; }
      S = newState(); registerCustom(S); ui.z = {}; Object.assign(wz, { step: 0, ceo: '', name: '', hl: '', cc: '', rg: null, lvl: 'ctry', q: '' }); ui.resetArm = false; $('modal').hidden = true; save(); renderWiz(); break;
    case 'chkUpd': checkUpdate(true); return;
    case 'getUpd': if (IS_WEB()) { if (S) { save(); cloudSave(true); } setTimeout(() => location.reload(), 600); return; } if (ui.locked) runUpdate(); else openUrl(ui.update.url); return;
    case 'dlPerm': { const P = UPD(); if (P) P.openInstallSettings(); return; }
    case 'dlInstall': { const P = UPD(); if (P) P.install().catch(e => { ui.dl = { st: 'err', msg: e.message }; lockView(); }); return; }
    case 'dlBrowser': openUrl(ui.update.url); return;
    case 'reload': location.reload(); return;
    case 'netRetry': netSet(); if (!S && USER) { SAVE_KEY = ''; onUser(USER); } return;
    case 'auRetry': if (au.mode === 'err') au.mode = 'wait'; if (USER) { SAVE_KEY = ''; AUP.n = 0; const u = USER; (DB ? DB.disableNetwork().then(() => DB.enableNetwork()).catch(() => {}) : Promise.resolve()).then(() => { if (USER === u && !S) onUser(u); }); } else location.reload(); return;
    case 'netHere': NET.kick = false; netView(); if (USER) { SAVE_KEY = ''; onUser(USER); } return;
  }
  save(); render(true);
}
document.addEventListener('click', e => {
  if (gs.block && e.target.closest('.lmap')) return;
  if (ui.place && e.target.closest('.lmap svg')) { placeAt(e, e.target.closest('.lmap svg')); return; }
  const t = e.target.closest('[data-a],[data-tab]');
  if (!t) { if (e.target.id === 'modal') $('modal').hidden = true; return; }
  if (t.dataset.tab) { if (t.dataset.tab === 'budowa' && ui.tab !== 'budowa' && !ui.placeB) ui.psub = null; if (ui.tab === t.dataset.tab) { ui.camT = null; setSnap(ui.snap === 'peek' ? 'half' : ui.snap); } else if (t.dataset.tab === 'bazar') { ui.brOpen = Date.now(); brLoad(ui.brEver ? 380 : 750); ui.brEver = 1; } ui.tab = t.dataset.tab; $('view').scrollTop = 0; render(true); return; }
  if (t.disabled) return;
  act(t.dataset.a, t.dataset);
});
document.addEventListener('scroll', e => { if (e.target.classList && e.target.classList.contains('bzCats')) ui.bzCatX = e.target.scrollLeft; }, true);
document.addEventListener('keydown', e => { const t = e.target; if (e.key === 'Enter' && t.dataset && t.dataset.url !== undefined) { e.preventDefault(); const v = t.value; t.blur(); brGoUrl(v); render(true); } });
document.addEventListener('focusin', e => { const t = e.target; if (t.dataset && t.dataset.url !== undefined) setTimeout(() => { try { t.select(); } catch (x) {} }, 0); });
document.addEventListener('focusout', e => { const t = e.target; if (t.dataset && t.dataset.url !== undefined) setTimeout(() => { if (document.activeElement !== t) t.value = brUrl(); }, 0); });
document.addEventListener('change', e => {
  const t = e.target, k = t.dataset.in; if (!k || k === 'admSort') return;
  if (k === 'buyG') ui.buyG = t.value;
  else if (k === 'buyQ') ui.buyQ = +t.value;
  else if (k === 'shipAt') ui.shipAt = t.value;
  else if (k === 'garAt') ui.garAt = t.value;
  else if (k === 'pdep') ui.pdep = t.value;
  else if (k === 'gg') ui.gg = t.value;
  else if (k === 'og') { ui.og[t.dataset.k] = t.value; if (t.dataset.k === 'lid') { delete ui.og.sid; delete ui.og.g; } if (t.dataset.k === 'sid') delete ui.og.g; }
  else if (k === 'rdep') { ui.rdep = t.value; openRecipes(); return; }
  else if (k === 'pmg') { ui.pmg = t.value; openPriceMap(); return; }
  else if (k === 'exFrom') { ui.ex.from = t.value; ui.ex.amt = ''; }
  else if (k === 'exTo') ui.ex.to = t.value;
  else if (k === 'bcc') { const cid = ui.bc, ls = BYC[cid].filter(l => l.cc === t.value); const own = ls.find(l => S.L[l.id]); ui.bl = (own || ls[0]).id; ui.rgSel = false; fitTo(ls); }
  else if (k === 'brg') { const cid = ui.bc, cc = LOC[ui.bl].cc;
    const ls = t.value === '' ? BYC[cid].filter(l => l.cc === cc) : BYC[cid].filter(l => l.rg === +t.value);
    ui.rgSel = t.value !== ''; if (ls.length) { const own = ls.find(l => S.L[l.id]); ui.bl = (own || ls[0]).id; fitTo(ls); } }
  else if (k === 'dpQ') { if (ui.dp) ui.dp.q = +t.value; }
  else if (k === 'loanAmt') ui.la = +t.value;
  else if (k === 'lpA') ui.lpv = +t.value;
  else if (k === 'bzS') ui.bzS = t.value;
  else if (k === 'ktS') ui.ktS = t.value;
  else if (['ktD', 'ktG', 'ktPer', 'ktDays', 'ktPr'].includes(k)) { const N = ui.ktN || (ui.ktN = {});
    if (k === 'ktD') { const [l, sid] = t.value.split('|'); N.lid = l; N.sid = sid; N.pr = null; } else if (k === 'ktG') { N.g = t.value; N.pr = null; } else if (k === 'ktPer') N.per = t.value; else if (k === 'ktDays') N.days = +t.value; else N.pr = t.value;
    ktNewSheet(); return; }
  else if (k === 'xkN') { const N = ui.xkN; if (!N) return; const f = t.dataset.k;
    if (f === 'st') { const [l, sid] = t.value.split('|'); N.lid = l; N.sid = sid; N.pv = null; }
    else if (f === 'g') { N.g = t.value; N.pv = null; N.q = String(+(qI(N.g, Math.max(qMin(N.g), 24 / G[N.g].w))).toFixed(3)); }
    else if (f === 'pl') N.pl = t.checked; else N[f] = ['n', 'ev', 'd0'].includes(f) ? +t.value : t.value;
    setTimeout(xkNewSheet); return; } // po zdarzeniu — nie podmieniamy pola w trakcie opuszczania go

  else if (k === 'xkTkQ') { const x = (S.xk || []).find(y => y.id === t.dataset.id); if (!x || !x.deal) return; x.deal.tkq = qI(x.g, clamp(+String(t.value).replace(',', '.') || x.deal.q, x.deal.q, x.deal.q * XK_CAP)); save(); setTimeout(xkPageRef); return; }
  else if (k === 'xf') { if (!ui.xf) return; const f = t.dataset.k; if (f === 'p') ui.xf.pv = t.value; else ui.xf[f] = ['n', 'ev', 'd0'].includes(f) ? +t.value : t.value; setTimeout(xcSheet); return; }
  else if (k === 'imG') { if (ui.im) { ui.im.g = t.value || null; ui.im.o = null; ui.im.m = null; ui.im.q = 0; imSheet(); } return; }
  else if (k === 'imCc') { if (ui.im) { ui.im.cc = t.value; const l = Object.keys(S.L).find(x => LOC[x].cc === t.value && imMags(t.value).some(y => y.lid === x)) || Object.keys(S.L).find(x => LOC[x].cc === t.value); if (l) ui.im.tl = l; ui.im.o = null; ui.im.m = null; ui.im.to = null; imSheet(); } return; }
  else if (k === 'imTo') { if (ui.im) { ui.im.to = t.value; imSheet(); } return; }
  else if (k === 'imMag') { if (ui.im) { const [l, id] = t.value.split('|'); ui.im.to = l; ui.im.mid = id; imSheet(); } return; }
  else if (k === 'imQ') { if (ui.im) ui.im.q = qI(ui.im.g, Math.max(0, +t.value || 0)); return; }
  else if (k === 'dpIqX') { if (ui.dp) ui.dp.iqX = Math.max(0, +t.value || 0); return; } // bez przerysowania — inaczej przycisk „Zapisz” znika spod palca
  else if (k === 'dpRt') { if (ui.dp) ui.dp.rt = t.checked; }
  else if (k === 'dpAuto') { if (ui.dp) ui.dp.auto = t.checked; }
  else if (k === 'dpFull') { if (ui.dp) ui.dp.full = t.checked; }
  else if (k === 'drvW' || k === 'drvH0' || k === 'drvH1') { const dd = (S.drv || []).find(x => x.id == t.dataset.id); if (!dd) return;
    if (k === 'drvW') { const v = +String(t.value).replace(',', '.') / rate(curOfCC(dd.cc)), mw = minW(dd.cc); if (!(v > 0)) return; if (v < mw - 1e-9) toast(`Nie można płacić mniej niż minimalna krajowa: ${mL(mw, LOC[S.veh.find(u => u.id === dd.vid)?.home] ? S.veh.find(u => u.id === dd.vid).home : S.hl)}/h`); dd.w = Math.max(mw, v); }
    else if (k === 'drvH0') dd.sh[0] = +t.value; else dd.sh[1] = +t.value;
    const u = S.veh.find(v => v.id === dd.vid); if (u && u.st === 'idle' && u.r) routeNext(S, u, false); save(); drvReopen(); render(false); return; }
  else if (['kpW', 'kpH0', 'kpH1', 'kpV'].includes(k)) { const dd = (S.drv || []).find(x => x.id == t.dataset.id); if (!dd) return;
    if (k === 'kpW') { const cur = curOfCC(dd.cc), v = (+String(t.value).replace(',', '.') || 0) / rate(cur), mw = minW(dd.cc); if (v < mw - 1e-9) toast(`Nie można płacić mniej niż minimalna krajowa (${mL(mw, drvLid(dd))}/h)`); dd.w = Math.max(mw, v); }
    else if (k === 'kpH0' || k === 'kpH1') { dd.sh[k === 'kpH0' ? 0 : 1] = +t.value; const u = S.veh.find(v => v.id === dd.vid); if (u && u.st === 'idle' && u.r) routeNext(S, u, false); }
    else { const u = t.value ? S.veh.find(v => v.id == t.value) : null, e = drvAssign(S, dd, u); toast(e || (u ? `${dd.n} → ${uName(u, false)}` : `${dd.n} → rezerwa`)); }
    save(); t.blur(); render(true); return; }
  else if (k === 'kpS') ui.kpS = t.value;
  else if (k === 'wkS') ui.wkS = t.value;
  else if (k === 'wkT' || k === 'wkW' || k === 'wkA') { const o = ui.wkSh || {}, b = bldOf(o.lid, o.id); if (!b) return;
    if (k === 'wkA') wkAgency(o.lid, b, Math.max(0, +t.value || 0));
    else if (k === 'wkT') { const v = Math.max(0, Math.round(+t.value || 0)); b.wt = v === staffNeed(b) ? null : v; wkCut(o.lid, b); }
    else { const cc = wkCC(o.lid), v = (+String(t.value).replace(',', '.') || 0) / rate(curOf(o.lid)); if (v < minW(cc) - 1e-9) toast(`Nie można płacić mniej niż minimalna krajowa (${mL(minW(cc), o.lid)}/h)`); b.ww = Math.max(minW(cc), v); }
    save(); t.blur(); wkSheet(o.lid, o.id); render(false); return; }
  else if (k === 'drvV') { const dd = (S.drv || []).find(x => x.id == t.dataset.id); if (!dd) return; const u = t.value ? S.veh.find(v => v.id == t.value) : null, e = drvAssign(S, dd, u); if (e) toast(e); else toast(u ? `${dd.n} → ${uName(u, false)}` : `${dd.n} → rezerwa`); save(); drvOne(dd.id); render(false); return; }
  else if (k === 'prS') ui.prS = t.value;
  else if (['cvV', 'cvH0', 'cvLen', 'cvW'].includes(k)) { const N = ui.cv; if (!N) return; if (k === 'cvV') { N.vid = t.value; N.w = null; const u = t.value && S.veh.find(v => v.id == t.value); if (u) { const x = nextSh(S, u); N.h0 = x[0]; N.len = 8; } } else if (k === 'cvH0') N.h0 = +t.value; else if (k === 'cvLen') N.len = +t.value; else N.w = t.value; cvOpen(N.id, N.s); return; }
  else if (['jbL', 'jbY', 'jbW', 'jbH0', 'jbLen', 'jbN', 'jbD'].includes(k)) { const J = ui.jb || (ui.jb = {}); if (k === 'jbL') { J.lid = t.value; J.w = null; } else if (k === 'jbY') J.minY = +t.value; else if (k === 'jbW') J.w = t.value; else if (k === 'jbH0') J.h0 = +t.value; else if (k === 'jbLen') J.len = +t.value; else if (k === 'jbN') J.n = +t.value; else J.days = +t.value; jobNewSheet(); return; }
  else if (k === 'grpN' || k === 'grH0' || k === 'grH1') { const gr = (S.vg || []).find(x => x.id == t.dataset.id); if (!gr) return;
    if (k === 'grpN') gr.n = clean(t.value).trim().slice(0, 40) || gr.n; else { const x = gr.sch[+t.dataset.i]; if (!x) return; if (k === 'grH0') x.h0 = +t.value; else x.h1 = +t.value % 24; }
    grpTick(S); save(); grpSheet(gr.id); render(true); return; }
  else if (k === 'notif') { S.notif = t.checked; if (t.checked) notifInit(); else notifClear(); save(); return; }
  else if (k === 'rtFull' || k === 'rtW') { const ship = t.dataset.k === 'sf', u = (ship ? S.ships : S.veh).find(x => x.id == t.dataset.id);
    if (u && u.r && G[u.r.g]) { if (k === 'rtFull') u.r.full = t.checked; else u.r.want = Math.max(qMin(u.r.g) > 1e-6 ? 1 : .001, qI(u.r.g, +t.value / G[u.r.g].w)); if (u.st === 'idle' && !u.pend) { u.wait = ''; routeNext(S, u, ship); } save(); } }
  else if (k === 'vehK') ui.vehK = t.value;
  t.blur(); render(true);
});

// ================== AKTUALIZACJE Z GITHUB ==================
function cmpVer(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  if (pb.some(isNaN)) return 1;
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const x = pa[i] || 0, y = pb[i] || 0; if (x !== y) return x > y ? 1 : -1; }
  return 0;
}
// wymuszona aktualizacja: zapis gry i blokada do czasu instalacji nowej wersji
const IS_WEB = () => !(window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform());
function forceUpdate() {
  if (VERSION === 'dev' || !ui.update || IS_WEB()) return;
  if (ui.dl && ['dl', 'inst', 'perm'].includes(ui.dl.st)) return;
  if (!ui.locked) { ui.locked = true; if (S) { save(); cloudSave(true); } }
  lockView();
}
const UPD = () => window.Capacitor && Capacitor.Plugins && Capacitor.Plugins.XyxUpdater;
try { const A = window.Capacitor && Capacitor.Plugins && Capacitor.Plugins.App; // Wstecz: okno → strona w przeglądarce → Firma → wyjście
  if (A && A.addListener) A.addListener('backButton', () => {
    if (!$('modal').hidden) { $('modal').hidden = true; return; }
    if (S && ui.tab === 'bazar' && brBack()) { render(true); return; }
    if (S && ui.tab !== 'firma' && !ui.dp) { ui.tab = 'firma'; render(true); return; }
    if (S && ui.dp) { ui.dp = null; render(true); return; }
    A.exitApp();
  });
} catch (e) {}
const mb = b => (b / 1048576).toFixed(1).replace('.', ',') + ' MB';
function lockView() {
  const el = $('lock'), nat = window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform(), d = ui.dl || {};
  el.hidden = false;
  let body;
  if (d.st === 'dl') body = `<h1>Pobieranie…</h1><p class="mut au-sub">Wersja ${esc(ui.update.v)}</p>
    <div class="dlbar"><i id="dlFill" style="width:${d.total ? d.loaded / d.total * 100 : 0}%"></i></div>
    <div class="row dlinfo"><b id="dlPct" class="grow">${d.total ? Math.round(d.loaded / d.total * 100) : 0}%</b><span id="dlMb" class="mut">${mb(d.loaded || 0)}${d.total ? ' / ' + mb(d.total) : ''}</span></div>
    <p class="mut small au-note">Nie zamykaj gry.</p>`;
  else if (d.st === 'perm') body = `<h1>Jedno pozwolenie</h1><p class="mut au-sub">Android musi pozwolić XyxWord instalować aktualizacje. Włącz <b>„Zezwalaj z tego źródła”</b> i wróć do gry.</p>
    <button class="btn p au-go" data-a="dlPerm">Otwórz ustawienia</button>`;
  else if (d.st === 'inst') body = `<h1>Pobrano</h1><p class="mut au-sub">Zatwierdź instalację w oknie systemu (<b>„Aktualizuj”</b>). Zapis gry zostanie.</p>
    <div class="dlbar"><i style="width:100%"></i></div><button class="btn p au-go" data-a="dlInstall" style="margin-top:16px">Zainstaluj</button>`;
  else if (d.st === 'err') body = `<h1>Nie udało się</h1><p class="warn au-sub">${esc(d.msg || '')}</p>
    <button class="btn p au-go" data-a="getUpd">Spróbuj ponownie</button><button class="btn au-guest" data-a="dlBrowser" style="margin-top:10px">Pobierz przez przeglądarkę</button>`;
  else body = `<h1>Wymagana aktualizacja</h1>
    <p class="mut au-sub">Dostępna jest nowa wersja <b>${esc(ui.update.v)}</b> (masz ${esc(VERSION)}).${S ? ' Twoja gra została zapisana.' : ''} Zainstaluj aktualizację, żeby grać dalej.</p>
    ${ui.update.notes ? `<div class="card small mut lock-notes">${esc(ui.update.notes).slice(0, 400)}</div>` : ''}
    <button class="btn p au-go" data-a="${nat ? 'getUpd' : 'reload'}">${nat ? 'Pobierz i zainstaluj' : 'Odśwież grę'}</button>`;
  el.innerHTML = `<div class="au-in lock-in"><div class="au-logo">${LOGO}</div>${body}</div>`;
}
function dlProgress() {
  const d = ui.dl, f = $('dlFill'); if (!f || !d) return;
  const p = d.total ? d.loaded / d.total : 0;
  f.style.width = (p * 100) + '%'; $('dlPct').textContent = Math.round(p * 100) + '%'; $('dlMb').textContent = mb(d.loaded) + (d.total ? ' / ' + mb(d.total) : '');
}
async function runUpdate() { // pobranie APK w aplikacji i uruchomienie instalatora (jak w CAR OS Connect)
  const P = UPD();
  if (!P) { openUrl(ui.update.url); return; }
  if (ui.dl && ui.dl.st === 'dl') return;
  try {
    const ok = (await P.canInstall()).value;
    if (!ok) { ui.dl = { st: 'perm' }; lockView(); return; }
    ui.dl = { st: 'dl', loaded: 0, total: 0 }; lockView();
    if (!ui.dlL) ui.dlL = await P.addListener('progress', e => { if (ui.dl && ui.dl.st === 'dl') { ui.dl.loaded = e.loaded; ui.dl.total = e.total; dlProgress(); } });
    await P.download({ url: ui.update.url });
    ui.dl = { st: 'inst' }; lockView();
    await P.install();
  } catch (e) { ui.dl = { st: 'err', msg: (e && e.message) || String(e) }; lockView(); }
}
async function checkUpdate(manual) {
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store' });
    if (!r.ok) throw new Error(r.status);
    const j = await r.json(), v = String(j.tag_name || '').replace(/^v/, '');
    const apk = (j.assets || []).find(a => a.name.endsWith('.apk'));
    if (v && cmpVer(v, VERSION) > 0) { ui.update = { v, url: apk ? apk.browser_download_url : j.html_url, notes: String(j.body || '').split(/\n\s*(Co-Authored-By|Claude-Session)/)[0].trim() }; renderUpd(); forceUpdate(); }
    else if (manual) toast('Masz najnowszą wersję');
  } catch (e) { if (manual) toast('Nie udało się połączyć z GitHub'); }
}
function openUrl(url) {
  const P = window.Capacitor && window.Capacitor.Plugins;
  const fallback = () => { if (window.Capacitor) location.href = url; else window.open(url, '_blank'); };
  if (P && P.Browser) P.Browser.open({ url }).catch(fallback);
  else fallback();
}

// ================== KONTA (Firebase: logowanie, rejestracja, zapis w chmurze) ==================
const FBC = window.XYX_FIREBASE;
let FB = null, DB = null, USER = null, cloudT = 0, cloudAt = 0;
if (FBC && window.firebase) {
  try {
    FB = firebase.initializeApp(FBC);
    DB = firebase.firestore();
    const nat = !!(window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform());
    try { DB.settings(nat ? { experimentalForceLongPolling: true, merge: true } : { experimentalAutoDetectLongPolling: true, merge: true }); } catch (e) {} // w aplikacji (WebView) strumień potrafi wisieć — długie odpytywanie jest pewniejsze
  } catch (e) { FB = null; }
}
const AUP = { t0: Date.now(), d0: 0, ph: 'auth', tA: 0, tD: 0, n: 0, run: 0 }; // czas startu: logowanie i pobranie zapisu (widać na ekranie łączenia)
const au = { mode: 'login', email: '', pass: '', pass2: '', busy: false, err: '', info: '', show: false };
const AUTH_ERR = {
  'auth/invalid-email': 'Nieprawidłowy adres e-mail.', 'auth/missing-password': 'Wpisz hasło.',
  'auth/weak-password': 'Hasło jest za słabe (min. 6 znaków).', 'auth/email-already-in-use': 'To konto już istnieje — zaloguj się.',
  'auth/invalid-credential': 'Zły e-mail lub hasło.', 'auth/wrong-password': 'Złe hasło.', 'auth/user-not-found': 'Nie ma takiego konta.',
  'auth/too-many-requests': 'Za dużo prób. Spróbuj za chwilę.', 'auth/network-request-failed': 'Brak połączenia z internetem.',
  'auth/user-disabled': 'Konto zablokowane.',
};
function cloudSave(now) {
  if (!USER || !DB || !S || !S.setup || isAdmin()) return;
  clearTimeout(cloudT);
  const go = () => {
    if (!S || !USER) return;
    if (!S.created) S.created = Date.now();
    const now = Date.now(), Ls = Object.values(S.L);
    DB.collection('users').doc(USER.uid).set({ save: JSON.stringify(S), updated: now, name: S.name, ceo: S.ceo, worth: Math.round(worth()), email: USER.email }, { merge: true })
      .then(() => { cloudAt = Date.now(); }).catch(() => {});
    // budynki widoczne dla innych graczy na mapie
    const items = []; for (const lid in S.L) { const L = S.L[lid]; for (const b of L.bld) { const [la, lo] = posOf(lid, b); items.push({ t: b.t, l: b.l, la, lo, lid }); }
      for (const p of plots(L)) if (p.g) { const [la, lo] = pLayout(p, pUsed(L, p))[0]; items.push({ t: 'gar', l: p.g, la, lo, lid }); } }
    const pl = []; for (const lid in S.L) for (const p of plots(S.L[lid])) pl.push({ lid, la: p.la, lo: p.lo, sz: p.sz, lv: p.lv, g: p.g || 0, mg: p.mg || 0, rot: p.rot || 0, pk: p.pk || 0, wj: p.wj ?? null, rd: p.rd || null, b: S.L[lid].bld.filter(b => b.p === p.id).map(b => b.t) });
    DB.collection('bld').doc(USER.uid).set({ uid: USER.uid, name: S.name, ceo: S.ceo, color: S.color, worth: Math.round(worth()), ts: now, items, p: pl }).catch(() => {});
    // podsumowanie dla panelu admina (bez całego zapisu)
    DB.collection('stats').doc(USER.uid).set({ uid: USER.uid, email: USER.email || '', name: S.name, ceo: S.ceo, color: S.color, hq: S.hq, hl: S.hl, diff: S.diff ?? 1,
      worth: Math.round(worth()), cash: Math.round(totUSD(S)), inc: Math.round(S.inc), hour: S.hour, season: S.season, pp: S.pp,
      bld: Ls.reduce((a, L) => a + L.bld.length, 0), lvl: Ls.reduce((a, L) => a + L.bld.reduce((x, b) => x + b.l, 0), 0), locs: Object.keys(S.L).length,
      ports: Ls.filter(L => L.port).length, lic: Object.keys(S.lic || {}).length, veh: S.veh.length, ships: S.ships.length, conts: Object.keys(S.c).length,
      created: S.created, updated: now, ver: VERSION, plat: window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform() ? 'android' : 'web' }, { merge: true }).catch(() => {});
  };
  if (now) go(); else cloudT = setTimeout(go, 20000);
}
function renderAuth() {
  const el = $('auth');
  if (S || ADM.on) { el.hidden = true; return; }
  el.hidden = false;
  if (au.mode === 'wait') { // etapy: logowanie → zapis z chmury (→ ponawianie); po 8 s podpowiedź i przycisk
    const now = Date.now(), sec = Math.floor((now - (AUP.ph === 'auth' ? AUP.t0 : AUP.d0)) / 1000), slow = sec >= 8;
    const txt = AUP.ph === 'auth' ? 'Logowanie…' : AUP.ph === 'retry' ? `Serwer nie odpowiada — łączę ponownie (${AUP.n})…` : AUP.ph === 'load' ? 'Wczytuję firmę i nadrabiam czas…' : 'Pobieram Twoją firmę z chmury…';
    const html = `<div class="au-in"><div class="au-logo">${LOGO}</div><h1>XyxWord</h1><div class="spin"></div><p class="mut" style="text-align:center">${txt}${sec >= 3 ? ` <span class="small">${sec} s</span>` : ''}</p>
      ${slow ? `<p class="mut small" style="text-align:center;margin-top:6px">Trwa dłużej niż zwykle — sprawdź internet (Wi-Fi / dane).</p><button class="btn au-go" data-a="auRetry">Spróbuj ponownie</button>` : ''}
      <p class="mut small" style="text-align:center;opacity:.6;margin-top:14px">logowanie ${AUP.tA ? (AUP.tA / 1e3).toFixed(1) + ' s' : '…'} · chmura ${AUP.tD ? (AUP.tD / 1e3).toFixed(1) + ' s' : AUP.ph === 'auth' ? '—' : '…'}${AUP.n ? ` · ponowień ${AUP.n}` : ''}</p></div>`;
    if (el.dataset.h !== html) { el.innerHTML = html; el.dataset.h = html; }
    return;
  }
  el.dataset.h = '';
  if (au.mode === 'err') { el.innerHTML = `<div class="au-in"><div class="au-logo">${LOGO}</div><h1>Nie udało się wczytać firmy</h1>
      <p class="mut au-sub">Zapis jest bezpieczny w chmurze — to błąd w grze. Zgłoszenie z opisem błędu poszło do twórcy automatycznie.</p>
      <button class="btn p au-go" data-a="auRetry">Spróbuj ponownie</button><button class="btn au-guest" data-a="logout" style="margin-top:10px">Wyloguj</button>
      <pre class="mut small" style="white-space:pre-wrap;word-break:break-word;margin-top:14px;max-height:30vh;overflow:auto;user-select:text">${esc(AUP.err || '')}</pre></div>`; return; }
  const reg = au.mode === 'register', rst = au.mode === 'reset';
  el.innerHTML = `<div class="au-in">
    <div class="au-logo">${LOGO}</div><h1>XyxWord</h1>
    <p class="mut au-sub">${rst ? 'Wyślemy Ci link do ustawienia nowego hasła.' : reg ? 'Załóż konto — gra zapisuje się w chmurze, zagrasz na każdym telefonie.' : 'Zaloguj się, żeby wrócić do swojego imperium.'}</p>
    ${!rst && guestSave() ? `<div class="card small au-mig"><b>Gra działa teraz tylko online.</b> Załóż konto albo zaloguj się na nowe — firma „${esc(guestSave().name || '')}” z tego urządzenia przejdzie na nie.</div>` : ''}
    ${FB ? `${rst ? '' : `<div class="au-tabs"><button class="${!reg ? 'on' : ''}" data-a="auMode" data-v="login">Logowanie</button><button class="${reg ? 'on' : ''}" data-a="auMode" data-v="register">Rejestracja</button><i class="${reg ? 'r' : ''}"></i></div>`}
    <form id="auForm" class="au-form" novalidate>
      <label class="f" for="auEmail">E-mail</label><input id="auEmail" data-au="email" type="email" inputmode="email" autocomplete="email" value="${esc(au.email)}" placeholder="ty@przyklad.pl">
      ${rst ? '' : `<label class="f" for="auPass">Hasło</label><div class="pw"><input id="auPass" data-au="pass" type="${au.show ? 'text' : 'password'}" autocomplete="${reg ? 'new-password' : 'current-password'}" value="${esc(au.pass)}" placeholder="min. 6 znaków">
        <button type="button" class="lnk" data-a="auShow">${au.show ? 'Ukryj' : 'Pokaż'}</button></div>`}
      ${reg ? `<label class="f" for="auPass2">Powtórz hasło</label><input id="auPass2" data-au="pass2" type="${au.show ? 'text' : 'password'}" autocomplete="new-password" value="${esc(au.pass2)}">` : ''}
      <div class="warn au-msg">${esc(au.err)}</div>${au.info ? `<div class="pos small au-msg">${esc(au.info)}</div>` : ''}
      <button class="btn p au-go ${au.busy ? 'busy' : ''}" type="submit" ${au.busy ? 'disabled' : ''}>${au.busy ? '<span class="spin s"></span>' : rst ? 'Wyślij link' : reg ? 'Załóż konto' : 'Zaloguj się'}</button>
    </form>
    ${rst ? '' : `<button class="btn au-google" data-a="auGoogle" ${au.busy ? 'disabled' : ''}><svg viewBox="0 0 48 48" width="20" height="20"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>Zaloguj przez Google</button>`}
    <div class="au-links">${rst ? '<button class="lnk" data-a="auMode" data-v="login">← Wróć do logowania</button>' : reg ? '' : '<button class="lnk" data-a="auMode" data-v="reset">Nie pamiętasz hasła?</button>'}</div>`
    : `<div class="card warn small">Nie udało się połączyć z serwerem gry. Sprawdź internet i uruchom grę ponownie.</div><button class="btn p au-go" data-a="reload">Spróbuj ponownie</button>`}
    ${VERSION === 'dev' ? '<div class="au-or"><span>dev</span></div><button class="btn au-guest" data-a="auGuest">Graj bez konta (tylko dev)</button>' : ''}
    <p class="mut small au-note">XyxWord to gra online — potrzebujesz konta i internetu. Firma zapisuje się w chmurze, zagrasz na każdym urządzeniu.</p></div>`;
}
const LOGO = `<svg viewBox="0 0 64 64" width="76" height="76"><rect class="b1" x="6" y="30" width="12" height="28" rx="2" fill="#e0823f"/><rect class="b2" x="26" y="18" width="12" height="40" rx="2" fill="#4aa3ff"/><rect class="b3" x="46" y="6" width="12" height="52" rx="2" fill="#3fcf7f"/></svg>`;
document.addEventListener('input', e => { const k = e.target.dataset.au; if (k) au[k] = e.target.value; });
document.addEventListener('submit', e => {
  if (e.target.id !== 'auForm') return;
  e.preventDefault(); auSubmit();
});
async function auSubmit() {
  if (au.busy || !FB) return;
  au.err = ''; au.info = '';
  let email = au.email.trim(), pass = au.pass; const A = firebase.auth();
  const admLogin = au.mode === 'login' && email.toLowerCase() === 'admin';
  if (admLogin) { email = ADMIN_EMAIL; pass = pass + ADMIN_PAD; }
  if (au.mode === 'register' && au.pass !== au.pass2) { au.err = 'Hasła nie są takie same.'; renderAuth(); return; }
  au.busy = true; renderAuth();
  try {
    if (au.mode === 'reset') { await A.sendPasswordResetEmail(email); au.info = 'Link wysłany — sprawdź skrzynkę (też spam).'; au.mode = 'login'; }
    else if (au.mode === 'register') { au.justReg = true; await A.createUserWithEmailAndPassword(email, au.pass); }
    else if (admLogin) {
      try { await A.signInWithEmailAndPassword(email, pass); }
      catch (e) { // pierwsze logowanie admina — konto zakłada się samo
        if (au.pass === 'admin' && /invalid-credential|user-not-found/.test(e.code || '')) await A.createUserWithEmailAndPassword(email, pass); else throw e;
      }
    } else await A.signInWithEmailAndPassword(email, au.pass);
  } catch (err) { au.err = AUTH_ERR[err.code] || ('Błąd: ' + (err.code || err.message)); au.justReg = false; }
  au.busy = false; if (!S) renderAuth();
}
async function auGoogle() {
  if (au.busy || !FB) return;
  au.err = ''; au.info = ''; au.busy = true; au.justReg = true; renderAuth();
  try {
    const C = window.Capacitor, P = C && C.Plugins && C.Plugins.FirebaseAuthentication;
    if (P && C.isNativePlatform && C.isNativePlatform()) { // Android: natywne okno Google → token → Firebase JS
      let r;
      try { r = await P.signInWithGoogle({ skipNativeAuth: true }); } // nowe okno Google (Credential Manager)
      catch (e) { // „No credentials available” — próba klasycznym oknem wyboru konta
        if (!/no credential/i.test(String((e && (e.message || e.code)) || e))) throw e;
        r = await P.signInWithGoogle({ skipNativeAuth: true, useCredentialManager: false });
      }
      const tok = r && r.credential && r.credential.idToken;
      if (!tok) throw { code: 'google/no-token' };
      await firebase.auth().signInWithCredential(firebase.auth.GoogleAuthProvider.credential(tok));
    } else await firebase.auth().signInWithPopup(new firebase.auth.GoogleAuthProvider());
  } catch (err) {
    const m = String((err && (err.code || err.message)) || err);
    au.err = /cancel|popup-closed|12501/i.test(m) ? '' : /no credential|developer_error|^10\b|: 10\b/i.test(m)
      ? 'Logowanie Google w aplikacji jest chwilowo niedostępne. Zaloguj się e-mailem albo przez Google w przeglądarce — to to samo konto.'
      : (AUTH_ERR[err.code] || 'Logowanie Google nie powiodło się: ' + m);
    au.justReg = false;
  }
  au.busy = false; if (!S) renderAuth();
}
async function onUser(user) {
  USER = user;
  if (!AUP.tA) AUP.tA = Date.now() - AUP.t0;
  if (!user) { bootListen(); if (!S) { au.mode = au.mode === 'wait' ? 'login' : au.mode; renderAuth(); } return; }
  if (S && SAVE_KEY === SAVE + '_' + user.uid) return;
  if (user.email === ADMIN_EMAIL) { S = null; $('wiz').hidden = true; bootListen(); openAdmin(); return; }
  setTimeout(() => { listenDeliv(); listenPay(); listenMyFb(); }, 1500);
  const run = ++AUP.run; if (!AUP.tA) AUP.tA = Date.now() - AUP.t0; AUP.ph = 'doc'; AUP.d0 = Date.now(); AUP.tD = 0; AUP.n = 0;
  au.mode = 'wait'; renderAuth();
  SAVE_KEY = SAVE + '_' + user.uid;
  let local = load(), cloud = null;
  try {
    const get1 = () => Promise.race([DB.collection('users').doc(user.uid).get({ source: 'server' }), new Promise((_, no) => setTimeout(() => no({ code: 'timeout' }), 10000))]);
    let d = null;
    for (let i = 0; ; i++) { try { d = await get1(); break; } catch (e) { // 10 s bez odpowiedzi: zerwij i nawiąż połączenie od nowa (do 3 razy)
      if (e.code !== 'timeout' || i >= 2 || run !== AUP.run) throw e; AUP.n = i + 1; AUP.ph = 'retry'; renderAuth();
      try { await DB.disableNetwork(); await DB.enableNetwork(); } catch (x) {} } }
    if (run !== AUP.run) return; AUP.tD = Date.now() - AUP.d0; AUP.ph = 'doc';
    if (d.exists && d.data().save) cloud = parseSave(d.data().save); NET.fb = true; }
  catch (e) { if (run !== AUP.run) return; if (VERSION !== 'dev') { NET.fb = false; netView(); clearTimeout(NET.rt); NET.rt = setTimeout(() => { if (USER === user && !S) { SAVE_KEY = ''; onUser(user); } }, 6000); return; } } // bez serwera nie startujemy (zapis z chmury jest najważniejszy)
  let s = [local, cloud].filter(Boolean).sort((a, b) => (b.last || 0) - (a.last || 0))[0] || null;
  if (!s) { // nowe konto: przenieś grę gościa z tego urządzenia, jeśli jest
    const guest = guestSave();
    if (guest) { s = guest; try { localStorage.removeItem(SAVE); localStorage.removeItem('xyx_guest'); } catch (e) {} setTimeout(() => toast('Twoja dotychczasowa gra została przeniesiona na konto'), 600); }
  }
  au.justReg = false; au.pass = au.pass2 = '';
  AUP.ph = 'load'; renderAuth(); await new Promise(r => setTimeout(r, 30)); if (run !== AUP.run) return; // pokaż „Wczytuję firmę…” zanim ruszy nadrabianie czasu
  try { startGame(s || newState()); }
  catch (e) { // zamiast wiecznego „Łączenie…”: pokaż błąd i wyślij zgłoszenie (bez tego nie da się go znaleźć)
    S = null; AUP.err = String((e && (e.stack || e.message)) || e).slice(0, 900); au.mode = 'err'; renderAuth();
    try { if (DB) DB.collection('zgloszenia').add({ k: 'bug', st: 'new', ts: Date.now(), uid: user.uid, email: user.email || '', name: (s && s.name) || '', ceo: (s && s.ceo) || '', ni: 0,
      txt: 'Automatycznie: gra nie wczytała się po zalogowaniu.\n' + AUP.err, d: { v: VERSION, plat: IS_WEB() ? 'web' : 'android', ua: navigator.userAgent.slice(0, 200), scr: `${innerWidth}×${innerHeight}`, tab: 'start', day: s ? Math.floor((s.hour || 0) / 24) + 1 : 0 } }).catch(() => {}); } catch (x) {}
    return; }
  setTimeout(bootListen, 400);
  cloudSave(true); sessClaim(user); setTimeout(() => { notifInit(); notifClear(); }, 2500);
  toast(`Zalogowano: ${user.email}`);
}
const guestSave = () => { const g = load(SAVE); return g && g.setup ? g : null; };
// ===== tylko online: bez internetu albo serwera gra stoi; jedno urządzenie naraz =====
const NET = { on: navigator.onLine !== false, fb: true, slow: 0, rt: 0, sess: null, unsub: null, kick: false };
const netGate = () => VERSION !== 'dev' || ui.netTest;
const online = () => NET.on && NET.fb;
function netView() {
  const el = $('net'); if (!el) return;
  const off = netGate() && USER && !online(), kick = NET.kick;
  el.hidden = !(off || kick);
  if (el.hidden) return;
  el.innerHTML = kick ? `<div class="au-in lock-in"><div class="au-logo">${LOGO}</div><h1>Grasz na innym urządzeniu</h1>
      <p class="mut au-sub">Na to konto zalogowano się gdzie indziej. Firma może działać tylko na jednym urządzeniu naraz — tam gra jest zapisywana.</p>
      <button class="btn p au-go" data-a="netHere">Graj tutaj</button><button class="btn au-guest" data-a="logout" style="margin-top:10px">Wyloguj</button></div>`
    : `<div class="au-in lock-in"><div class="au-logo">${LOGO}</div><h1>Brak połączenia</h1>
      <p class="mut au-sub">XyxWord działa tylko online. ${S ? 'Gra jest wstrzymana i ruszy sama, gdy wróci internet — to, co się w tym czasie wydarzy, zostanie nadrobione.' : 'Łączę z serwerem gry…'}</p>
      <div class="spin" style="margin:18px auto"></div><button class="btn au-go" data-a="netRetry">Spróbuj teraz</button></div>`;
}
function netSet(on) { // zmiana stanu połączenia
  const was = online(); NET.on = navigator.onLine !== false; if (on !== undefined) NET.fb = on;
  if (online() && !was && S && S.setup) { advance(S, gNow()); save(); render(true); }
  netView();
}
window.addEventListener('online', () => netSet());
window.addEventListener('offline', () => netSet());
function sessClaim(user) { // to urządzenie gra; inne logowanie na to konto je wyrzuci
  if (!DB || !user || isAdmin()) return;
  NET.kick = false; NET.sess = Math.random().toString(36).slice(2) + Date.now().toString(36); if (NET.unsub) NET.unsub();
  const ref = DB.collection('sess').doc(user.uid);
  ref.set({ id: NET.sess, ts: Date.now(), plat: IS_WEB() ? 'web' : 'android' }).then(() => {
    NET.unsub = ref.onSnapshot(d => { if (!d.exists || d.metadata.hasPendingWrites || !S) return; const x = d.data();
      if (x.id && x.id !== NET.sess) { NET.kick = true; clearTimeout(cloudT); try { localStorage.setItem(SAVE_KEY, JSON.stringify(S)); } catch (e) {} S = null; $('modal').hidden = true; netView(); } }, () => {});
  }).catch(() => {});
}
function startGame(s) {
  if (!s.setup) Object.assign(wz, { step: 0, ceo: '', name: '', hl: '', cc: '', rg: null, lvl: 'ctry', q: '' });
  S = s; if (S.theme && THEMES[S.theme]) { if (S.theme !== theme()) setTheme(S.theme); } else { S.theme = theme(); S.mapStyle = THEMES[S.theme].map; }
  registerCustom(S); ui.z = {}; ui.dp = null; ui.camT = null; ui.snapTab = null; ui.animTab = null; ui.cashShown = null; ui.wzLast = null; if (LM) LM.cid = null;
  ui.bc = S.hq; ui.bl = ui.ml = S.hl; ui.tab = UI2 ? 'pulpit' : 'firma'; applyUI2(UI2);
  if (S.setup) {
    timeSync(S); if (S.act == null) S.act = S.clock || gNow();
    for (const u of [...(S.veh || []), ...(S.ships || [])]) if (u.rq) { if (u.rq.length < 2) { if (u.rq[0]) u.r = u.rq[0]; delete u.rq; delete u.rqi; continue; } // zlecenia po wczytaniu: u.r = to samo zlecenie co w kolejce
      const i = u.r ? u.rq.findIndex(t => rSig(t) === rSig(u.r)) : -1; if (i >= 0) { u.r = u.rq[i]; u.rqi = i; } else { u.r = u.rq[0]; u.rqi = -1; } }
    if (!S.pkG) { S.pkG = S.clock + 2 * DAY; if (Object.values(S.L).some(L => L.bld.length)) addNews(S, '🅿️ Nowość: pracownicy potrzebują parkingu (miejsca = ludzie na zmianie +10%) z wjazdem z ulicy. Masz 2 doby — potem bez parkingu morale spada, a załogi się skarżą. Działka → Parking, a w Ustawieniu i łączeniu: Wjazd z ulicy.'); }
    if (!S.mig93) { S.mig93 = 1; const n = S.veh.filter(u => uRq(u).some(t => LAW[t.g]) && !VEH[u.k].sl).length; // auta tylko lawetą
      if (n || Object.values(S.L).some(L => L.bld.some(b => B[b.t] && B[b.t].out && Object.keys(B[b.t].out).some(g => LAW[g])))) addNews(S, `🚗 Samochody i traktory wozi teraz tylko laweta (Transport › Pojazdy: laweta 4 auta, autotransporter 8 lub 12 aut; traktor zajmuje 3 miejsca). Towary liczone w sztukach sprzedajesz i wozisz tylko w całych sztukach.${n ? ` ${n} ${pl(n, 'pojazd ma', 'pojazdy mają', 'pojazdów ma')} trasy z autami — stoją, aż dasz lawetę.` : ''}`); }
    if (!S.mig79) { S.mig79 = 1; if (Object.keys(S.L).length) addNews(S, '🚜 Nowość: zakład bierze wsad od razu tylko z tej samej działki (jego skład, magazyn i inne zakłady na niej). Z innej działki towar dowozi wózek zakładu — liczy się czas przejazdu i mała opłata (Finanse: Przewóz między działkami).'); }
    if (!S.mig74) { S.mig74 = 1; S.off = S.off || {}; const hc = homeCC(), made = [];
      for (const lid in S.L) { const cc = LOC[lid] && LOC[lid].cc, L = S.L[lid]; if (!cc || cc === hc || S.off[cc] || !(plots(L).length || (L.bld || []).length)) continue; S.off[cc] = { lid, t: S.clock, auto: 1 }; made.push(`${LOC[lid].n} (${cName(cc)})`); }
      if (made.length) addNews(S, `🏢 Nowość: biura. Żeby kupić działkę w innym państwie, potrzebna licencja i biuro. Tam, gdzie już działasz, biura otwarto za darmo: ${made.join(', ')}.`); }
    if (!S.mig72) { S.mig72 = 1; for (const d of S.drv || []) d.rot = true; } // rotacja zmian u wszystkich (domyślnie)
    if (!S.mig58) { S.mig58 = 1; for (const d of S.drv || []) { if (!d.kat) d.kat = 'CE'; if (!d.age) d.age = 24 + (hashS('a' + d.id) % 30); if (!d.lid) { const u = S.veh.find(v => v.id === d.vid); d.lid = u ? u.home : S.hl; } }
      if ((S.drv || []).length) addNews(S, '👥 Nowość: Transport › Kierowcy — przypisujesz kierowców do aut, a na praca.xyx (Ogłoszenia) szukasz nowych i dajesz ogłoszenia o pracę.'); }
    if (!S.mig56) { S.mig56 = 1; S.drv = S.drv || []; for (const u of S.veh) if (!drvsOf(S, u).length) { const cc = LOC[u.home] ? LOC[u.home].cc : 'PL', c = drvCands(S, cc)[0] || { n: 'Kierowca', cc };
      S.drv.push({ id: S.nid++, n: c.n, cc, x: 0, w: minW(cc), m: 72, vid: u.id, t0: S.clock, sh: [6, 14], rot: true }); }
      if (S.veh.length) addNews(S, '👤 Nowość: kierowcy. Każdy pojazd dostał kierowcę na zmianę 6:00–14:00 z płacą minimalną — ustaw zmiany i płace w Firma → Kadry.'); }
    if (!S.mig55) { S.mig55 = 1; for (const u of [...S.veh, ...S.ships]) if (u.r && u.r.auto && isCtDrop(u.r.dr, u.r.g)) u.r.auto = false; // trasy na kontrakt jeździły jako „najlepszy odbiorca”
      for (const gr of S.vg || []) for (const x of gr.sch) if (x.r && x.r.auto && isCtDrop(x.r.dr, x.r.g)) x.r.auto = false; }
    const off = (gNow() - (S.clock || gNow())) / HOUR, away = (gNow() - S.act) / HOUR;
    if (off > .05) {
      const c0 = totUSD(S); S.skip = 0; advance(S, gNow());
      const d = totUSD(S) - c0, res = `${d >= 0 ? '+' : ''}${mH(d)}`;
      if (away > OFFLINE_MAX_H) addNews(S, `Byłeś poza grą ${durTxt(away * HOUR)}. Fabryki pracowały ${OFFLINE_MAX_H} h, potem spały; pojazdy jeździły dalej${S.skip ? ` (świat nadrobiony do ${CATCH_MAX_H / 24} dób)` : ''}. Wynik: ${res}`);
      setTimeout(() => toast(away > OFFLINE_MAX_H ? `Poza grą ${durTxt(away * HOUR)} — fabryki spały po ${OFFLINE_MAX_H} h, pojazdy jeździły · ${res}` : `Pod Twoją nieobecność minęło ${durTxt(off * HOUR)} · ${res}`), 400);
    } else advance(S, gNow());
    S.act = S.clock; S.zzz = 0;
  }
  acc = 0; prev = performance.now();
  save(); renderAuth(); render(true); renderWiz();
}
function logout() {
  notifClear();
  if (NET.unsub) { NET.unsub(); NET.unsub = null; } if (NET.kick) { NET.kick = false; S = null; } netView();
  if (ADM.on) { ADM.on = false; if (ADM.unsub) ADM.unsub(); ADM.unsub = null; if (ADM.fbUnsub) ADM.fbUnsub(); ADM.fbUnsub = null; ADM.fb = []; $('adm').hidden = true; ui.place = false; }
  fbStop();
  if (USER) { save(); cloudSave(true); }
  S = null; SAVE_KEY = SAVE; $('modal').hidden = true; $('wiz').hidden = true;
  au.mode = 'login'; au.err = ''; au.info = '';
  if (USER && FB) firebase.auth().signOut(); else renderAuth();
}

// ================== ADMIN: miejscowości dla wszystkich ==================
const ADMIN_EMAIL = 'admin@xyxword.game', ADMIN_PAD = '_xyxword'; // Firebase wymaga min. 6 znaków hasła
const isAdmin = () => !!(USER && USER.email === ADMIN_EMAIL);
function adminAdd(p) {
  if (!DB || !isAdmin()) return;
  const id = 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  DB.collection('places').doc(id).set({ ...p, id, by: USER.uid, ts: Date.now(), del: false })
    .then(() => { toast(`${p.n} — dodana dla wszystkich`); })
    .catch(e => toast('Błąd zapisu: ' + (e.code || e.message) + ' (reguły Firestore?)'));
  GLOBAL = GLOBAL.filter(g => g.id !== id).concat([{ ...p, id }]); registerCustom(S);
  ui.np = null; $('modal').hidden = true; if (S) { ui.bl = id; ui.place = false; render(true); } else renderAdmin();
}
function adminDel(id) {
  if (!DB || !isAdmin()) return;
  DB.collection('places').doc(id).set({ del: true }, { merge: true }).then(() => toast('Usunięto')).catch(e => toast('Błąd: ' + (e.code || e.message)));
}
// ===== HANDEL MIĘDZY GRACZAMI: zlecenia skupu (escrow) i dostawy =====
function listenTime() { // tempo czasu gry dla wszystkich (ustawia admin)
  if (!DB || ui.timeUnsub) return;
  ui.timeUnsub = DB.collection('cfg').doc('time').onSnapshot({ includeMetadataChanges: true }, d => {
    if (d.metadata.fromCache) { if (!NET.slow) NET.slow = setTimeout(() => { NET.slow = 0; netSet(false); }, 12000); } else { clearTimeout(NET.slow); NET.slow = 0; if (!NET.fb) netSet(true); }
    const js = JSON.stringify(d.exists ? d.data() : null); if (js === ui.tcLast) return; ui.tcLast = js; // zmiana tylko stanu połączenia — nic nowego
    const c = d.exists ? { ...TC0, ...d.data() } : TC0, old = TCFG;
    TCFG = c; try { localStorage.setItem('xyx_tcfg', JSON.stringify(c)); } catch (e) {}
    const ch = old.m !== c.m || old.k !== c.k || old.ep !== c.ep;
    if (S && S.setup) { timeSync(S); advance(S, gNow()); save(); render(true); if (ch) toast(`Tempo czasu gry: ${tcTxt(c)}`); }
    if (ADM.on && ADM.tab === 'czas') renderAdmin();
  }, () => {});
}
function listenOrders() { if (!DB || ui.ordUnsub) return; ui.ordUnsub = DB.collection('orders').onSnapshot(sn => { ORD = sn.docs.map(d => ({ id: d.id, ...d.data() })); }, () => {}); }
function listenDeliv() {
  if (!DB || !USER || ui.delUnsub) return;
  ui.delUnsub = DB.collection('deliveries').where('to', '==', USER.uid).onSnapshot(sn => { for (const d of sn.docs) recvDeliv(d); }, () => {});
}
function recvDeliv(doc) {
  const x = doc.data(); if (!S || !S.setup || !G[x.g]) return;
  S.gotDel = S.gotDel || {}; if (S.gotDel[doc.id]) { doc.ref.delete().catch(() => {}); return; }
  const L = S.L[x.lid];
  if (L) { const put = putL(L, x.g, x.q, x.sid || 'b' + x.bid); if (x.q - put > 1e-9) { L.yard = L.yard || {}; L.yard[x.g] = (L.yard[x.g] || 0) + x.q - put; } }
  S.gotDel[doc.id] = Date.now(); const ks = Object.keys(S.gotDel); if (ks.length > 200) for (const k of ks.slice(0, 50)) delete S.gotDel[k];
  addNews(S, `Dostawa od gracza ${clean(x.fromName || '?')}: ${uq(x.q, x.g)} ${G[x.g].n} → ${LOC[x.lid] ? LOC[x.lid].n : '?'}`); save();
  doc.ref.delete().catch(() => {});
}
function ordSheet(lid, bid) {
  const b = S.L[lid].bld.find(x => x.id == bid); if (!b) return; const d = B[b.t], c = curOf(lid);
  $('modal').hidden = false;
  $('modal').innerHTML = `<div class="sheet"><div class="row"><b class="grow" style="font-size:17px">👤 Skup od graczy — ${d.n}</b><button class="btn s" data-a="close">Zamknij</button></div>
    <div class="mut small" style="margin:6px 0 10px">Inni gracze zobaczą Twój zakład w ${esc(LOC[lid].n)} jako odbiorcę i mogą przywieźć surowiec. Pieniądze za całe zlecenie są blokowane z góry; anulowanie zwraca resztę.</div>
    ${Object.keys(d.in).map(g => { const id = `${USER.uid}_${bid}_${g}`, o = ORD.find(x => x.id === id), base = lBase(S, lid, g);
      return `<div class="card"><b>${G[g].n}</b> <span class="mut small">· rynkowo ok. ${mL(base, lid)}/${G[g].u}</span>
        ${o ? `<div class="row" style="margin-top:6px"><div class="grow">Zlecenie: ${mL(o.price, lid)}/${G[g].u} · zostało ${uq(o.left, g)}</div><button class="btn s" data-a="ordDel" data-id="${id}" data-l="${lid}" data-b="${bid}">Anuluj</button></div>`
          : `<div class="grid2"><div><label class="f">Cena (${c} / ${G[g].u})</label><input id="ordP_${g}" type="number" inputmode="decimal" step="any" value="${Math.round(base * 1.05 * rate(c) * 100) / 100}"></div>
            <div><label class="f">Ilość (${G[g].u})</label><input id="ordQ_${g}" type="number" inputmode="decimal" step="any" value="${niceQ(capQ(b.t, b.l) * d.in[g] * 24)}"></div></div>
            <div class="btns"><button class="btn p" data-a="ordNew" data-l="${lid}" data-id="${bid}" data-g="${g}">Wystaw zlecenie</button></div>`}</div>`; }).join('')}</div>`;
}
function ordCreate(lid, bid, g, price, q) {
  if (!USER || !DB || !(price > 0) || !(q > 0)) { toast('Podaj cenę i ilość'); return; }
  const id = `${USER.uid}_${bid}_${g}`, cost = price * q; if (ORD.some(o => o.id === id)) return;
  if (!canL(lid, cost)) { toast(`Za mało ${curOf(lid)} — zlecenie blokuje ${mL(cost, lid)}`); return; }
  const b = S.L[lid].bld.find(x => x.id == bid), [la, lo] = posOf(lid, b);
  payC(S, curOf(lid), cost); save();
  DB.collection('orders').doc(id).set({ uid: USER.uid, name: S.name, lid, bid: +bid, bt: b.t, g, price, left: q, la, lo, ts: Date.now() })
    .then(() => { toast(`Zlecenie wystawione: ${uq(q, g)} ${G[g].n}`); setTimeout(() => ordSheet(lid, bid), 300); })
    .catch(() => { earnC(S, curOf(lid), cost); save(); toast('Nie udało się wystawić zlecenia (sprawdź reguły Firestore)'); });
}
function ordCancel(id, lid, bid) {
  const ref = DB.collection('orders').doc(id);
  DB.runTransaction(tx => tx.get(ref).then(d => { if (!d.exists) return 0; const x = d.data(); tx.delete(ref); return x.left * x.price; }))
    .then(v => { if (v > 0) earnC(S, curOf(lid), v); save(); toast(`Zlecenie anulowane — zwrot ${mL(v || 0, lid)}`); setTimeout(() => ordSheet(lid, bid), 300); render(); })
    .catch(() => toast('Nie udało się anulować'));
}
function pendNPC(p) { const f = firmsOf(p.lid).filter(x => x.gs.includes(p.g)).sort((a, b) => fPrice(S, b, p.g) - fPrice(S, a, p.g))[0];
  if (f) { const r = sellNPC(S, f, p.g, p.q); addNews(S, `Zakład gracza nie przyjął całości — ${uq(p.q, p.g)} ${G[p.g].n} sprzedano firmie ${f.n} za ${mL(r, p.lid)}`); }
  else { const L = ensureL(S, p.lid); L.yard = L.yard || {}; L.yard[p.g] = (L.yard[p.g] || 0) + p.q; } }
// ===== GIEŁDA: oferty sprzedaży graczy (towar zablokowany w ofercie) i płatności =====
let OFF = [];
function listenOffers() { if (!DB || ui.offUnsub) return; ui.offUnsub = DB.collection('offers').onSnapshot(sn => { OFF = sn.docs.map(d => ({ id: d.id, ...d.data() })); if (S && ui.tab === 'gielda') render(false); }, () => {}); }
function listenPay() {
  if (!DB || !USER || ui.payUnsub) return;
  ui.payUnsub = DB.collection('payments').where('to', '==', USER.uid).onSnapshot(sn => { for (const d of sn.docs) recvPay(d); }, () => {});
}
function recvPay(doc) {
  const x = doc.data(); if (!S || !S.setup) return;
  S.gotDel = S.gotDel || {}; if (S.gotDel[doc.id]) { doc.ref.delete().catch(() => {}); return; }
  if (x.ad) { // ktoś kupił z mojego ogłoszenia
    const lid = LOC[x.lid] ? x.lid : S.hl; earnC(S, curOf(lid), x.amt); S.gotDel[doc.id] = Date.now();
    addNews(S, `🏷️ Sprzedane z ogłoszenia: ${clean(x.ad.name || '')} — kupił(a) ${clean(x.fromName || '?')}, +${mL(x.amt, lid)}`); save();
    setTimeout(() => toast(`🏷️ Sprzedane: +${mL(x.amt, lid)}`), 300); doc.ref.delete().catch(() => {}); return;
  }
  const lid = LOC[x.lid] ? x.lid : S.hl; earnC(S, curOf(lid), x.amt * (1 - taxOf(lid))); fin(S, 'sprz', x.amt * (1 - taxOf(lid))); fq(S, 2, x.g, x.q); pxAdd(S, x.g, 's', x.amt * (1 - taxOf(lid)), x.q);
  S.gotDel[doc.id] = Date.now();
  addNews(S, `Gracz ${clean(x.fromName || '?')} odebrał ${uq(x.q, x.g)} ${G[x.g] ? G[x.g].n : x.g} z Twojej oferty — +${mL(x.amt * (1 - taxOf(lid)), lid)}`); save();
  doc.ref.delete().catch(() => {});
}
function offCreate(lid, sid, g, q, price) {
  if (!USER || !DB) { toast('Zaloguj się, żeby wystawiać oferty'); return; }
  const L = S.L[lid], st = stById(L, sid); if (!st || !(q > 0) || !(price > 0)) { toast('Podaj ilość i cenę'); return; }
  q = fl(Math.min(q, st.inv[g] || 0)); if (q <= 0) return;
  st.inv[g] -= q; if (st.inv[g] < 1e-9) delete st.inv[g];
  const [la, lo] = stPos(lid, st); save();
  DB.collection('offers').add({ uid: USER.uid, name: S.name, lid, la, lo, g, price, left: q, ts: Date.now() })
    .then(() => { toast(`Oferta wystawiona: ${uq(q, g)} ${G[g].n}`); ui.og = {}; render(); })
    .catch(() => { add(L, g, q); save(); toast('Nie udało się wystawić oferty (sprawdź reguły Firestore)'); });
}
function offCancel(id) {
  const ref = DB.collection('offers').doc(id);
  DB.runTransaction(tx => tx.get(ref).then(d => { if (!d.exists) return null; const x = d.data(); tx.delete(ref); return x; }))
    .then(x => { if (x && x.left > 0) { const L = ensureL(S, x.lid); add(L, x.g, x.left); toast(`Oferta zdjęta — ${uq(x.left, x.g)} ${G[x.g].n} wraca do składu`); save(); render(); } })
    .catch(() => toast('Nie udało się zdjąć oferty'));
}
function pendOffer(p) { // kupno z oferty gracza przy odbiorze
  const u = (p.ship ? S.ships : S.veh).find(x => x.id === p.vid), done = (took, txt) => {
    if (u) { u.pend = 0; u.wait = ''; if (took > 0) { u.g = p.g; u.q = took; } addNews(S, txt); afterPick(S, u, p.ship); } save(); render(false); };
  if (!DB || !USER) { S.pend.shift(); done(0, 'Oferta gracza niedostępna offline'); return; }
  ui.pendBusy = true;
  const ref = DB.collection('offers').doc(p.oid), c = curOf(p.lid);
  DB.runTransaction(tx => tx.get(ref).then(d => {
    if (!d.exists) return { took: 0 };
    const x = d.data(), afford = wal(S, c) / rate(c) / x.price, took = fl(Math.min(p.q, x.left, afford));
    if (took > 0) { tx.update(ref, { left: x.left - took, ts: Date.now() }); tx.set(DB.collection('payments').doc(), { to: x.uid, from: USER.uid, fromName: S.name, lid: x.lid, g: x.g, q: took, amt: took * x.price, ts: Date.now() }); }
    return { took, price: x.price, name: x.name };
  })).then(r => { S.pend.shift(); if (r.took > 0) { payC(S, c, r.took * r.price); fin(S, 'zak', -r.took * r.price); fq(S, 3, p.g, r.took); pxAdd(S, p.g, 'b', r.took * r.price, r.took); } done(r.took, r.took > 0 ? `Kupiono od gracza ${clean(r.name || '?')}: ${uq(r.took, p.g)} ${G[p.g].n} za ${mL(r.took * r.price, p.lid)}` : 'Oferta gracza już niedostępna albo brak pieniędzy'); })
    .catch(() => {}).finally(() => { ui.pendBusy = false; });
}
function processPend() { // rozliczenia z innymi graczami
  if (!S || !S.pend || !S.pend.length || ui.pendBusy) return;
  const p = S.pend[0];
  if (p.t === 'of') { pendOffer(p); return; }
  if (p.t === 'kt') { pendKt(p); return; }
  if (!DB || !USER) { S.pend.shift(); pendNPC(p); return; }
  ui.pendBusy = true;
  const ref = DB.collection('orders').doc(p.fid.slice(2));
  DB.runTransaction(tx => tx.get(ref).then(d => {
    if (!d.exists) return { took: 0 };
    const x = d.data(), took = Math.min(p.q, x.left);
    if (took > 0) { tx.update(ref, { left: x.left - took, ts: Date.now() }); tx.set(DB.collection('deliveries').doc(), { to: x.uid, from: USER.uid, fromName: S.name, lid: x.lid, bid: x.bid, g: x.g, q: took, ts: Date.now() }); }
    return { took, price: x.price, name: x.name };
  })).then(r => {
    S.pend.shift();
    if (r.took > 0) { const rev = r.took * r.price * (1 - taxOf(p.lid)); earnC(S, curOf(p.lid), rev); fin(S, 'sprz', rev); fq(S, 2, p.g, r.took); pxAdd(S, p.g, 's', rev, r.took); if (S.tut) S.tut.sold = true; addNews(S, `Gracz ${clean(r.name || '?')} zapłacił ${mL(rev, p.lid)} za ${uq(r.took, p.g)} ${G[p.g].n}`); }
    if (p.q - (r.took || 0) > 1e-9) pendNPC({ ...p, q: p.q - (r.took || 0) });
    save(); render(false);
  }).catch(() => {}).finally(() => { ui.pendBusy = false; });
}
function listenBld() {
  if (!DB || ui.bldUnsub) return;
  ui.bldUnsub = DB.collection('bld').onSnapshot(snap => { OTH = snap.docs.map(d => ({ ...d.data(), uid: d.id })); if (LM && LM.ready) drawLM(); }, () => {});
}
function listenPlaces() {
  if (!DB) return;
  DB.collection('places').onSnapshot(snap => {
    GLOBAL = snap.docs.map(d => ({ ...d.data(), id: d.id })).filter(g => g.ov ? !!LOC[g.id] || CN[g.c] : CN[g.c] && isFinite(g.la) && isFinite(g.lo));
    try { localStorage.setItem('xyx_places', JSON.stringify(GLOBAL)); } catch (e) {}
    registerCustom(S);
    if (S) render(true);
    if (ADM.on && ADM.tab === 'miejsca') renderAdmin();
  }, () => {});
}

// ================== ZGŁOSZENIA: błędy i pomysły (Ustawienia → panel admina) ==================
const FB_K = { bug: { ic: '🐞', n: 'Błąd' }, upg: { ic: '💡', n: 'Ulepszenie' }, new: { ic: '✨', n: 'Nowa funkcja' } };
const FB_ST = { new: ['Nowe', 'u'], wip: ['W trakcie', 'p'], done: ['Zrobione', 'g'], no: ['Odrzucone', 'w'] };
const FB_IMG = 3, FB_IMG_MAX = 880000; // zdjęcia: max 3, razem < ~0,9 MB (limit dokumentu Firestore 1 MB)
const FBMY = { list: [], unsub: null, newsed: {} };
const fbTot = a => a.reduce((x, s) => x + s.length, 0);
const imgShrink = (src, max, q) => new Promise((ok, no) => { // zmniejsza zdjęcie (dłuższy bok max px) i zapisuje jako JPEG
  const go = url => { const im = new Image(); im.onload = () => { const k = Math.min(1, max / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(im.width * k)); c.height = Math.max(1, Math.round(im.height * k));
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height); ok(c.toDataURL('image/jpeg', q)); }; im.onerror = no; im.src = url; };
  if (typeof src === 'string') go(src); else { const r = new FileReader(); r.onload = () => go(r.result); r.onerror = no; r.readAsDataURL(src); }
});
function fbOpen(k) { ui.fbMine = false; if (!ui.fb || ui.fb.done || (ui.fb.k === 'bug') !== (k === 'bug')) ui.fb = { k, txt: '', imgs: [], busy: false, done: false, err: '' }; fbSheet(); }
function fbSheet() {
  const f = ui.fb, m = $('modal'), bug = f.k === 'bug'; m.hidden = false;
  const head = t => `<div class="row fbHd"><button class="btn s" data-a="settings">‹ Wstecz</button><b class="grow">${t}</b></div>`;
  if (f.done) { m.innerHTML = `<div class="sheet fbS">${head(bug ? '🐞 Zgłoś błąd' : '💡 Twój pomysł')}<div class="fbOk"><div class="fbOkI">✓</div><b>${bug ? 'Zgłoszenie wysłane' : 'Pomysł wysłany'}</b>
      <div class="mut small">${f.queued ? 'Brak internetu — wyślemy automatycznie, gdy połączenie wróci. ' : ''}Trafiło prosto do twórcy gry. ${USER ? 'Status i odpowiedź zobaczysz w Ustawieniach → Moje zgłoszenia.' : 'Gość nie dostaje odpowiedzi — załóż konto, żeby widzieć status.'}</div></div>
      <div class="btns">${USER ? '<button class="btn" data-a="fbMine">Moje zgłoszenia</button>' : ''}<button class="btn p" data-a="settings">Gotowe</button></div></div>`; return; }
  const ph = bug ? 'Np. W Budowie po kliknięciu „Kup działkę” nic się nie dzieje. Wcześniej zmieniłem miejscowość na Seelow.' : f.k === 'upg' ? 'Np. W Transporcie chciałbym sortować pojazdy po zysku na godzinę.' : 'Np. Giełda paliw, na której gracze sprzedają sobie nawzajem.';
  m.innerHTML = `<div class="sheet fbS">${head(bug ? '🐞 Zgłoś błąd' : '💡 Twój pomysł')}
    ${bug ? '' : `<div class="btns fbSeg">${['upg', 'new'].map(k => `<button class="toggle ${f.k === k ? 'on' : ''}" data-a="fbK" data-v="${k}">${FB_K[k].ic} ${k === 'upg' ? 'Ulepszenie' : 'Nowa funkcja'}</button>`).join('')}</div>`}
    <label class="f" for="fbT">${bug ? 'Co się stało? Co robiłeś chwilę wcześniej?' : f.k === 'upg' ? 'Co ulepszyć i jak?' : 'Jaka funkcja i jak ma działać?'}</label>
    <textarea id="fbT" class="fbTa" data-fb="txt" rows="6" maxlength="3000" placeholder="${esc(ph)}">${esc(f.txt)}</textarea>
    <div class="mut small fbCnt"><span id="fbCnt">${f.txt.length}</span>/3000</div>
    <label class="f">Zdjęcia ${bug ? '— zrzut ekranu bardzo pomaga' : '(opcjonalnie)'} · do ${FB_IMG}</label>
    <div class="fbImgs">${f.imgs.map((src, i) => `<div class="fbIm"><img src="${src}" alt="Zdjęcie ${i + 1}" data-a="fbView" data-i="${i}"><button data-a="fbImDel" data-i="${i}" aria-label="Usuń zdjęcie">✕</button></div>`).join('')}
      ${f.imgs.length < FB_IMG ? `<label class="fbAdd ${f.load ? 'ld' : ''}"><b>${f.load ? '…' : '＋'}</b><span>${f.load ? 'Wczytuję' : 'Dodaj zdjęcie'}</span><input type="file" accept="image/*" multiple data-fbimg="1" hidden></label>` : ''}</div>
    <div class="mut small" style="margin-top:10px">Razem ze zgłoszeniem wyślemy wersję gry (${esc(VERSION)}), model telefonu, rozmiar ekranu i dzień gry — to pomaga znaleźć błąd.</div>
    ${f.err ? `<div class="warn" style="margin-top:8px">${esc(f.err)}</div>` : ''}
    <button class="btn p fbSend" data-a="fbSend" ${f.busy || f.load || f.txt.trim().length < 5 ? 'disabled' : ''}>${f.busy ? 'Wysyłanie…' : bug ? 'Wyślij zgłoszenie' : 'Wyślij pomysł'}</button></div>`;
}
async function fbAddImgs(files) {
  const f = ui.fb; if (!f || !files || !files.length) return; f.load = true; f.err = ''; fbSheet();
  for (const file of [...files].slice(0, FB_IMG - f.imgs.length)) { try { f.imgs.push(await imgShrink(file, 1280, .72)); } catch (e) { f.err = 'Nie udało się wczytać zdjęcia — wybierz inne.'; } }
  let mx = 1280, q = .72; while (fbTot(f.imgs) > FB_IMG_MAX && mx > 400) { mx = Math.round(mx * .8); q = Math.max(.5, q - .05); try { f.imgs = await Promise.all(f.imgs.map(x => imgShrink(x, mx, q))); } catch (e) { break; } }
  f.load = false; if (ui.fb === f && !$('modal').hidden && !ui.fbMine) fbSheet();
}
function fbSend() {
  const f = ui.fb; if (!f || f.busy || f.load) return; const txt = f.txt.trim();
  if (txt.length < 5) { toast('Opisz to trochę dokładniej'); return; }
  if (!DB) { f.err = 'Brak połączenia z serwerem gry — spróbuj później.'; fbSheet(); return; }
  if (Date.now() - (ui.fbLast || 0) < 30e3) { f.err = 'Poczekaj chwilę przed wysłaniem kolejnego zgłoszenia.'; fbSheet(); return; }
  f.busy = true; f.err = ''; fbSheet();
  const now = Date.now(), ref = DB.collection('zgloszenia').doc(), b = DB.batch(), uid = USER ? USER.uid : 'gosc';
  b.set(ref, { k: f.k, txt, st: 'new', ts: now, uid, email: USER ? USER.email || '' : '', name: S ? S.name : '', ceo: S ? S.ceo : '', ni: f.imgs.length,
    d: { v: VERSION, plat: IS_WEB() ? 'web' : 'android', ua: navigator.userAgent.slice(0, 200), scr: `${innerWidth}×${innerHeight} @${Math.round(devicePixelRatio * 100) / 100}x`, tab: ui.tab || '', day: S ? Math.floor((S.hour || 0) / 24) + 1 : 0, hl: S && LOC[S.hl] ? LOC[S.hl].n : '', worth: S ? Math.round(worth()) : 0, th: theme() } });
  if (f.imgs.length) b.set(DB.collection('zglImg').doc(ref.id), { uid, imgs: f.imgs, ts: now });
  let fin = false; const ok = queued => { if (fin) return; fin = true; ui.fbLast = Date.now(); f.busy = false; f.done = true; f.queued = queued; if (ui.fb === f && !$('modal').hidden && !ui.fbMine) fbSheet(); toast(f.k === 'bug' ? '🐞 Zgłoszenie wysłane — dzięki!' : '💡 Pomysł wysłany — dzięki!'); };
  setTimeout(() => ok(true), 15000); // offline: Firestore wyśle, gdy wróci internet
  b.commit().then(() => ok(false)).catch(e => { if (fin) return; fin = true; f.busy = false;
    f.err = e && e.code === 'permission-denied' ? 'Serwer odrzucił zgłoszenie (reguły bazy). Spróbuj później.' : `Nie udało się wysłać (${(e && (e.code || e.message)) || 'błąd'}). Sprawdź internet.`; if (ui.fb === f && !$('modal').hidden) fbSheet(); });
}
const fbUnread = () => { const seen = (S && S.fbSeen) || {}; return FBMY.list.filter(x => x.up && seen[x.id] !== x.up).length; };
function fbBadge() { const g = document.querySelector('.gear'); if (g) g.classList.toggle('dot', !!(S && fbUnread())); }
function listenMyFb() {
  if (!DB || !USER || isAdmin() || FBMY.unsub) return; const me = USER.uid;
  FBMY.unsub = DB.collection('zgloszenia').where('uid', '==', me).onSnapshot(sn => {
    if (!USER || USER.uid !== me) return;
    FBMY.list = sn.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (b.ts || 0) - (a.ts || 0));
    const seen = (S && S.fbSeen) || {};
    for (const x of FBMY.list) if (x.up && seen[x.id] !== x.up && FBMY.newsed[x.id] !== x.up && S) { FBMY.newsed[x.id] = x.up;
      addNews(S, `📬 ${x.re && x.rt === x.up ? 'Odpowiedź twórcy' : 'Nowy status: ' + (FB_ST[x.st] || FB_ST.new)[0]} — „${x.txt.slice(0, 50)}${x.txt.length > 50 ? '…' : ''}” (Ustawienia → Moje zgłoszenia)`); }
    fbBadge(); if (ui.fbMine && !$('modal').hidden) fbMineSheet();
  }, () => {});
}
function fbStop() { if (FBMY.unsub) FBMY.unsub(); FBMY.unsub = null; FBMY.list = []; FBMY.newsed = {}; fbBadge(); }
function fbMineSheet() {
  ui.fbMine = true; const m = $('modal'), L = FBMY.list, seen = S ? (S.fbSeen = S.fbSeen || {}) : {}; m.hidden = false;
  m.innerHTML = `<div class="sheet fbS"><div class="row fbHd"><button class="btn s" data-a="settings">‹ Wstecz</button><b class="grow">📬 Moje zgłoszenia</b></div>
    ${L.length ? L.map(x => { const st = FB_ST[x.st] || FB_ST.new, k = FB_K[x.k] || FB_K.bug, nw = x.up && seen[x.id] !== x.up;
      return `<div class="card fbC ${nw ? 'nw' : ''}"><div class="row"><span class="grow"><b>${k.ic} ${k.n}</b> <span class="mut small">· ${dt(x.ts)}</span></span><span class="ltag fbSt ${x.st || 'new'}">${st[0]}</span></div>
        <div class="fbTx">${esc(x.txt)}</div>${x.ni ? `<div class="mut small" style="margin-top:4px">📷 ${x.ni} ${pl(x.ni, 'zdjęcie', 'zdjęcia', 'zdjęć')}</div>` : ''}
        ${x.re ? `<div class="fbRe"><b>Odpowiedź twórcy</b> <span class="mut small">· ${dt(x.rt)}</span><div class="fbTx">${esc(x.re)}</div></div>` : ''}</div>`; }).join('')
      : '<div class="card mut">Nie wysłałeś jeszcze żadnego zgłoszenia.</div>'}
    <div class="btns"><button class="btn" data-a="fbOpen" data-v="bug">🐞 Zgłoś błąd</button><button class="btn" data-a="fbOpen" data-v="upg">💡 Zaproponuj</button></div></div>`;
  if (S) { for (const x of L) if (x.up) seen[x.id] = x.up; fbBadge(); }
}
function fbView(src) { const m = $('modal'); ui.fbBack = !m.hidden ? (ui.fbMine ? 'mine' : ui.fb && !ui.fb.done ? 'fb' : '') : ''; m.hidden = false; m.innerHTML = `<div class="imgV" data-a="fbViewX"><img src="${src}" alt="Zdjęcie"><button class="btn s" data-a="fbViewX">Zamknij</button></div>`; }
// --- admin: lista zgłoszeń ---
const FBF = { open: x => x.st === 'new' || x.st === 'wip', bug: x => x.k === 'bug', idea: x => x.k !== 'bug', all: () => true };
function admFbListen() {
  if (!DB || !isAdmin() || ADM.fbUnsub) return;
  ADM.fbUnsub = DB.collection('zgloszenia').orderBy('ts', 'desc').limit(300).onSnapshot(sn => {
    ADM.fb = sn.docs.map(d => ({ id: d.id, ...d.data() })); ADM.fbErr = '';
    const ae = document.activeElement; if (!(ae && ae.closest && ae.closest('#adm input, #adm textarea'))) renderAdmin(); else admTabsLbl();
  }, e => { ADM.fbErr = 'Brak dostępu do zgłoszeń — opublikuj nowe reguły Firestore. (' + (e.code || '') + ')'; renderAdmin(); });
}
function admFbImgs(id) {
  ADM.fbImg = ADM.fbImg || {}; if (ADM.fbImg[id] || !DB) return; ADM.fbImg[id] = 'load';
  DB.collection('zglImg').doc(id).get().then(d => { ADM.fbImg[id] = d.exists ? (d.data().imgs || []) : []; renderAdmin(); }).catch(() => { ADM.fbImg[id] = 'err'; renderAdmin(); });
}
function admFb() {
  const L = ADM.fb || [], F = ADM.fbF || 'open', list = L.filter(FBF[F]), I = ADM.fbImg || {};
  list.slice(0, 30).forEach(x => { if (x.ni && !I[x.id]) admFbImgs(x.id); });
  const chip = (k, n) => `<button class="${F === k ? 'on' : ''}" data-a="admFbF" data-v="${k}">${n} <span class="mut">${L.filter(FBF[k]).length}</span></button>`;
  return `${ADM.fbErr ? `<div class="card warn">${esc(ADM.fbErr)}</div>` : ''}<div class="chips">${chip('open', 'Otwarte')}${chip('bug', '🐞 Błędy')}${chip('idea', '💡 Pomysły')}${chip('all', 'Wszystkie')}</div>
    ${list.map(x => { const st = FB_ST[x.st] || FB_ST.new, k = FB_K[x.k] || FB_K.bug, d = x.d || {}, im = I[x.id];
      return `<div class="card fbA ${x.st === 'new' ? 'nw' : ''}"><div class="row"><span class="ltag ${x.k === 'bug' ? 'u' : 'g'}">${k.ic} ${k.n}</span><span class="grow mut small">${dt(x.ts)} · ${ago(x.ts)}</span><span class="ltag fbSt ${x.st || 'new'}">${st[0]}</span></div>
        <div class="fbFrom"><b>${esc(x.name || '—')}</b>${x.ceo ? ` <span class="mut small">· ${esc(x.ceo)}</span>` : ''}<div class="mut small">${x.email ? esc(x.email) : 'gość (bez konta — nie zobaczy odpowiedzi)'}</div></div>
        <div class="fbTx">${esc(x.txt)}</div>
        ${x.ni ? `<div class="fbImgs fbAI">${Array.isArray(im) ? im.map(src => `<div class="fbIm"><img src="${src}" alt="Zdjęcie" data-a="admFbView" data-id="${esc(x.id)}" data-i="${im.indexOf(src)}"></div>`).join('') : `<div class="mut small">${im === 'err' ? 'Nie udało się wczytać zdjęć.' : `📷 Wczytuję ${x.ni} ${pl(x.ni, 'zdjęcie', 'zdjęcia', 'zdjęć')}…`}</div>`}</div>` : ''}
        <details class="fbD"><summary>Urządzenie i gra</summary><div class="mut small">Wersja ${esc(d.v || '?')} · ${d.plat === 'android' ? 'Android' : 'przeglądarka'} · ekran ${esc(d.scr || '?')} · zakładka ${esc(d.tab || '—')} · dzień gry ${d.day || '—'} · siedziba ${esc(d.hl || '—')} · wartość ${money(d.worth || 0)}<br>${esc(d.ua || '')}</div></details>
        <div class="btns fbStB">${Object.entries(FB_ST).map(([s, [n]]) => `<button class="toggle ${x.st === s ? 'on' : ''}" data-a="admFbSt" data-id="${esc(x.id)}" data-v="${s}">${n}</button>`).join('')}</div>
        ${x.re ? `<div class="fbRe"><b>Twoja odpowiedź</b> <span class="mut small">· ${dt(x.rt)}</span><div class="fbTx">${esc(x.re)}</div></div>` : ''}
        ${x.uid !== 'gosc' ? `<textarea id="fbRe_${esc(x.id)}" class="fbTa" rows="2" maxlength="2000" placeholder="${x.re ? 'Zmień odpowiedź' : 'Odpowiedz graczowi — zobaczy to w grze'}"></textarea>` : ''}
        <div class="btns">${x.uid !== 'gosc' ? `<button class="btn p s" data-a="admFbRe" data-id="${esc(x.id)}">Wyślij odpowiedź</button>` : ''}<button class="btn s" data-a="admFbDel" data-id="${esc(x.id)}" style="${ADM.fbDel === x.id ? 'background:var(--bad);color:#fff' : ''}">${ADM.fbDel === x.id ? 'Na pewno usunąć?' : 'Usuń'}</button></div></div>`; }).join('')
      || `<div class="card mut">${L.length ? 'Brak zgłoszeń w tym filtrze.' : 'Jeszcze nikt nic nie zgłosił.'}</div>`}`;
}
function admFbUpd(id, data, msg) {
  if (!DB || !isAdmin()) return;
  DB.collection('zgloszenia').doc(id).update(data).then(() => msg && toast(msg)).catch(e => toast('Błąd zapisu: ' + (e.code || e.message)));
}
function admTabsLbl() { const b = document.querySelector('#adm [data-a=admTab][data-v=zgl]'); if (b) b.innerHTML = admZglLbl(); }
const admZglLbl = () => { const n = (ADM.fb || []).filter(x => x.st === 'new').length; return `Zgłoszenia${n ? ` <span class="brBadge">${n}</span>` : ''}`; };

// ================== PANEL ADMINISTRATORA ==================
const ADM = { on: false, tab: 'gracze', players: [], q: '', sort: 'worth', unsub: null, cid: 'eu', err: '' };
const ago = t => { if (!t) return '—'; const m = (Date.now() - t) / 6e4; return m < 2 ? 'teraz' : m < 60 ? Math.round(m) + ' min temu' : m < 1440 ? Math.round(m / 60) + ' h temu' : Math.round(m / 1440) + ' dni temu'; };
const dt = t => t ? new Date(t).toLocaleString('pl-PL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
function openAdmin() {
  ADM.on = true; ui.place = true; ui.bl = ''; $('view').innerHTML = ''; renderAuth(); $('adm').hidden = false; renderAdmin();
  if (DB && !ADM.unsub) ADM.unsub = DB.collection('stats').onSnapshot(snap => {
    ADM.players = snap.docs.map(d => ({ ...d.data(), uid: d.id })); ADM.err = '';
    const ae = document.activeElement; if (!(ae && ae.closest && ae.closest('#adm input'))) renderAdmin(); else renderAdminList();
  }, e => { ADM.err = 'Brak dostępu do listy graczy — opublikuj nowe reguły Firestore. (' + (e.code || '') + ')'; renderAdmin(); });
  admFbListen();
  setTimeout(() => toast('Zalogowano jako administrator'), 300);
}
function admPlayers() {
  const q = norm(ADM.q.trim());
  const by = { worth: (a, b) => (b.worth || 0) - (a.worth || 0), active: (a, b) => (b.updated || 0) - (a.updated || 0), new: (a, b) => (b.created || 0) - (a.created || 0) }[ADM.sort];
  return ADM.players.filter(p => !q || norm(`${p.email} ${p.name} ${p.ceo}`).includes(q)).sort(by);
}
function renderAdminList() {
  const el = $('admList'); if (!el) return;
  const list = admPlayers();
  el.innerHTML = list.map((p, i) => `<button class="card pl" data-a="admPl" data-id="${esc(p.uid)}" style="--i:${Math.min(i, 12)}">
      <span class="dot" style="background:${esc(p.color || '#888')}"></span>
      <span class="grow"><b>${esc(p.name || '—')}</b> <span class="mut small">· ${esc(p.ceo || '')}</span><br><span class="mut small">${esc(p.email)} · ${ago(p.updated)}</span></span>
      <span class="n"><b>${money(p.worth || 0)}</b><br><span class="mut small">${LOC[p.hl] ? LOC[p.hl].n : (CN[p.hq] || {}).n || ''}</span></span></button>`).join('')
    || `<div class="card mut">${ADM.players.length ? 'Brak wyników.' : 'Brak graczy z kontem. (Gracze bez konta nie są widoczni.)'}</div>`;
}
function admStats() {
  const P = ADM.players, now = Date.now(), D = 864e5;
  const sum = f => P.reduce((a, p) => a + (+p[f] || 0), 0);
  const act1 = P.filter(p => now - (p.updated || 0) < D).length, act7 = P.filter(p => now - (p.updated || 0) < 7 * D).length, new7 = P.filter(p => now - (p.created || 0) < 7 * D).length;
  const kpi = [['Gracze', P.length], ['Aktywni 24 h', act1], ['Aktywni 7 dni', act7], ['Nowi 7 dni', new7], ['Łączna wartość', money(sum('worth'))],
    ['Średnia wartość', money(P.length ? sum('worth') / P.length : 0)], ['Zakłady', sum('bld')], ['Pojazdy / statki', `${sum('veh')} / ${sum('ships')}`],
    ['Porty', sum('ports')], ['Miejscowości admina', GLOBAL.filter(g => !g.del).length]];
  const bars = (title, rows) => { const mx = Math.max(1, ...rows.map(r => r[1]));
    return `<h2>${title}</h2><div class="card">${rows.map(([n, v]) => `<div class="hb"><span>${esc(n)}</span><div class="bar"><i style="width:${v / mx * 100}%"></i></div><b>${v}</b></div>`).join('')}</div>`; };
  const days = [...Array(7)].map((_, i) => { const d0 = new Date(now - (6 - i) * D); d0.setHours(0, 0, 0, 0); const d1 = +d0 + D;
    return [d0.toLocaleDateString('pl-PL', { weekday: 'short', day: 'numeric' }), P.filter(p => p.created >= +d0 && p.created < d1).length]; });
  const top = [...P].sort((a, b) => (b.worth || 0) - (a.worth || 0)).slice(0, 10);
  return `<div class="kpis">${kpi.map(([n, v]) => `<div class="kpi"><span>${n}</span><b>${v}</b></div>`).join('')}</div>
    ${bars('Rejestracje — ostatnie 7 dni', days)}
    ${bars('Siedziby wg kontynentów', CONT.map(c => [c.n, P.filter(p => p.hq === c.id).length]))}
    ${bars('Poziom trudności', DIFF.map((d, i) => [d.n, P.filter(p => (p.diff ?? 1) === i).length]))}
    ${bars('Platforma', [['Android', P.filter(p => p.plat === 'android').length], ['Przeglądarka', P.filter(p => p.plat !== 'android').length]])}
    <h2>Top 10 firm</h2><div class="card"><table><thead><tr><th>#</th><th>Firma</th><th class="n">Wartość</th></tr></thead><tbody>
    ${top.map((p, i) => `<tr><td>${i + 1}</td><td>${esc(p.name || '—')}<div class="mut small">${esc(p.email)}</div></td><td class="n">${money(p.worth || 0)}</td></tr>`).join('')}</tbody></table></div>`;
}
function admSearch() {
  const q = norm((ADM.pq || '').trim()); if (q.length < 2) return '<div class="mut small">Wpisz min. 2 litery.</div>';
  const out = [];
  for (const l of LOCS) { if (l.c !== ADM.cid || l.u) continue; if ((l.nn || (l.nn = norm(l.n))).includes(q)) { out.push(l); if (out.length >= 20) break; } }
  return out.map(l => `<button class="card pl" data-a="admEd" data-id="${esc(l.id)}"><span class="grow"><b>${esc(l.n)}</b>${l.hide ? ' <span class="ltag u">ukryta</span>' : ''}${l._o ? ' <span class="ltag g">edytowana</span>' : ''}<br>
    <span class="mut small">${flag(l.cc)} ${cName(l.cc)}${rName(l) ? ' · ' + esc(rName(l)) : ''} · ${l.t === 'm' ? 'miasto' : 'wieś'}${l.pop ? ' · ' + popTxt(l.pop) : ''}</span></span><span class="mut small">Edytuj ›</span></button>`).join('') || '<div class="mut small">Brak wyników.</div>';
}
function admPlaces() {
  const list = GLOBAL.filter(g => !g.del && !g.ov).sort((a, b) => (b.ts || 0) - (a.ts || 0)), ovs = GLOBAL.filter(g => g.ov && LOC[g.id]);
  return `<div class="chips">${CONT.map(c => `<button class="${c.id === ADM.cid ? 'on' : ''}" data-a="admCont" data-c="${c.id}">${c.n}</button>`).join('')}</div>
    <div class="placebar"><span class="grow">Dotknij <b>miejscowości</b> na mapie, żeby ją edytować, albo <b>pustego miejsca</b>, żeby dodać nową.</span></div>
    ${lmapOn() ? '<div id="lmapSlot" class="lslot"></div>' : '<div class="card mut small">Mapa szczegółowa niedostępna (brak internetu / WebGL) — użyj współrzędnych poniżej.</div>'}
    <h2>Edytuj miejscowość</h2><div class="card"><input id="admPQ" data-admpq="1" type="search" placeholder="Szukaj (${CN[ADM.cid].n}): np. Dębno" value="${esc(ADM.pq || '')}" autocomplete="off"><div id="admPR" style="margin-top:8px">${admSearch()}</div></div>
    <h2>Dodaj po współrzędnych</h2><div class="card"><div class="grid2">
      <div><label class="f" for="admLa">Szerokość (lat)</label><input id="admLa" type="number" inputmode="decimal" step="any" placeholder="52.7389"></div>
      <div><label class="f" for="admLo">Długość (lon)</label><input id="admLo" type="number" inputmode="decimal" step="any" placeholder="14.4521"></div></div>
      <div class="btns"><button class="btn p" data-a="admLL">Dalej</button><span class="mut small" style="align-self:center">z Google Maps: przytrzymaj punkt → skopiuj współrzędne</span></div></div>
    <h2>Dodane miejscowości (${list.length})</h2><div class="card">${list.map(g => `<div class="row" style="padding:6px 0;border-bottom:1px solid var(--line)"><div class="grow"><b>${esc(g.n)}</b> <span class="ltag ${g.t === 'm' ? 'm' : 'w'}">${g.t === 'm' ? 'Miasto' : 'Wieś'}</span>
      <div class="mut small">${CN[g.c] ? CN[g.c].n : g.c} · ${(+g.la).toFixed(4)}, ${(+g.lo).toFixed(4)}${g.pop ? ' · ' + popTxt(g.pop) : ''}${g.port ? ' · port' : ''}</div></div>
      <button class="btn s" data-a="admEd" data-id="${esc(g.id)}">Edytuj</button></div>`).join('') || '<div class="mut">Brak.</div>'}</div>
    <h2>Zmienione / ukryte z bazy (${ovs.length})</h2><div class="card">${ovs.map(g => { const l = LOC[g.id]; return `<div class="row" style="padding:6px 0;border-bottom:1px solid var(--line)"><div class="grow"><b>${esc(l.n)}</b>${g.del ? ' <span class="ltag u">ukryta</span>' : ' <span class="ltag g">edytowana</span>'}
      <div class="mut small">${flag(l.cc)} ${cName(l.cc)} · oryginał: ${esc((l._o || l).n)}</div></div>
      <button class="btn s" data-a="admEd" data-id="${esc(g.id)}">Edytuj</button></div>`; }).join('') || '<div class="mut">Brak.</div>'}</div>`;
}
// okno edycji miejscowości (admin): nazwa, typ, ludność, port, położenie; zapis widzą wszyscy gracze
function admEdit(id) {
  const l = LOC[id]; if (!l) return;
  const ov = GLOBAL.find(g => g.id === id && g.ov);
  ui.ed = { id, n: l.n, t: l.t, pop: l.pop || 0, port: !!l.port, la: l.la, lo: l.lo, g: !!l.g, ov: !!ov, hidden: !!(ov && ov.del) };
  edSheet();
}
function edSheet() {
  const e = ui.ed, l = LOC[e.id];
  $('modal').hidden = false;
  $('modal').innerHTML = `<div class="sheet"><div class="row"><b class="grow" style="font-size:17px">Edycja: ${esc(l.n)}</b><button class="btn s" data-a="close">Zamknij</button></div>
    <div class="mut small" style="margin-top:4px">${flag(l.cc)} ${cName(l.cc)}${rName(l) ? ' · ' + esc(rName(l)) : ''} · ${e.g ? 'dodana przez admina' : 'z bazy' + (e.ov ? ' (zmieniona)' : '')}${e.hidden ? ' · UKRYTA' : ''}</div>
    <label class="f" for="edN">Nazwa</label><input id="edN" data-ed="n" maxlength="30" value="${esc(e.n)}">
    <label class="f">Typ</label><div class="grid2">${['w', 'm'].map(t => `<button class="wz-opt ${e.t === t ? 'on' : ''}" data-a="edSet" data-k="t" data-v="${t}"><b>${TYPE[t].n}</b></button>`).join('')}</div>
    <div class="grid2"><div><label class="f" for="edP">Ludność</label><input id="edP" data-ed="pop" type="number" inputmode="numeric" min="0" value="${e.pop}"></div>
      <div><label class="f">&nbsp;</label><button class="toggle ${e.port ? 'on' : ''}" data-a="edSet" data-k="port" style="width:100%;min-height:40px">Port: ${e.port ? 'tak' : 'nie'}</button></div></div>
    <div class="grid2"><div><label class="f" for="edLa">Szerokość (lat)</label><input id="edLa" data-ed="la" type="number" inputmode="decimal" step="any" value="${e.la}"></div>
      <div><label class="f" for="edLo">Długość (lon)</label><input id="edLo" data-ed="lo" type="number" inputmode="decimal" step="any" value="${e.lo}"></div></div>
    <div id="edErr" class="warn"></div>
    <div class="btns"><button class="btn p" data-a="edSave">Zapisz dla wszystkich</button>
      ${e.g ? '<button class="btn" data-a="edDel">Usuń</button>' : e.hidden ? '<button class="btn" data-a="edRestore">Przywróć</button>' : '<button class="btn" data-a="edHide">Ukryj</button>'}
      ${e.ov ? '<button class="btn" data-a="edRestore">Przywróć oryginał</button>' : ''}</div></div>`;
}
function edWrite(data, msg) {
  if (!DB || !isAdmin()) return;
  const e = ui.ed;
  DB.collection('places').doc(e.id).set(data, { merge: true }).then(() => toast(msg)).catch(er => toast('Błąd zapisu: ' + (er.code || er.message)));
  $('modal').hidden = true;
}
// --- admin: czas gry ---
const TPRE = [['local', 1, 'Czas lokalny 1:1', 'zegar gry = zegar w telefonie'], ['fast', 1, '1:1', '1 h gry trwa 1 h'], ['fast', 10, '1:10', '1 h gry trwa 6 min'],
  ['fast', 60, '1:60', '1 h gry trwa 1 min'], ['fast', 360, '1:360', '1 dzień gry trwa 4 min'], ['fast', 0, 'Pauza', 'świat stoi u wszystkich']];
const fmtT = t => new Date(t).toLocaleString('pl-PL', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const tSame = (a, b) => a && b && a.m === b.m && (a.m === 'local' || a.k === b.k);
function tDiffTxt() { const d = gNow() - Date.now(); return TCFG.m === 'local' || Math.abs(d) < 3e4 ? 'zgodny z zegarem rzeczywistym' : `${d > 0 ? 'przed' : 'za'} czasem rzeczywistym o ${durTxt(Math.abs(d))}`; }
function admTime() {
  const c = TCFG, sel = ADM.tsel, g = gNow(), now = Date.now();
  let h = `<div class="card tclock"><div class="mut small">Czas gry teraz</div><div class="tbig" id="admClk">${fmtT(g)}</div>
    <div class="row" style="margin-top:6px"><span class="ltag ${c.m === 'local' ? 'w' : c.k === 0 ? 'u' : 'p'}">${tcTxt(c)}</span><span class="grow mut small" id="admClk2">${tDiffTxt()}</span></div>
    ${c.ts ? `<div class="mut small" style="margin-top:4px">Zmienione ${dt(c.ts)} (${ago(c.ts)})</div>` : ''}</div>`;
  h += `<h2>Tempo dla wszystkich graczy</h2><div class="tgrid">${TPRE.map(([m, k, n, d]) => { const x = { m, k }, cur = tSame(c, x), on = tSame(sel, x);
    return `<button class="tp ${on ? 'on' : ''} ${cur ? 'cur' : ''}" data-a="admTsel" data-m="${m}" data-k="${k}"><b>${n}</b><small>${cur ? 'ustawione teraz' : d}</small></button>`; }).join('')}</div>
    <label class="f">Własne tempo (ile minut gry na 1 minutę)</label><div class="row"><input id="admK" type="number" min="0" max="3600" step="1" inputmode="decimal" placeholder="np. 30" value="${sel && sel.m === 'fast' && !TPRE.some(t => t[1] === sel.k && t[0] === 'fast') ? sel.k : ''}"><button class="btn" data-a="admTk">Wybierz</button></div>`;
  if (sel) {
    const d = g - now, H = 36e5, lst = [];
    if (sel.m === 'local') {
      if (c.m === 'local') lst.push('Gra już jest w czasie lokalnym.');
      else if (Math.abs(d) > 3e4) lst.push(`Zegar gry ${d > 0 ? 'cofnie się' : 'przeskoczy do przodu'} o ${durTxt(Math.abs(d))} do czasu rzeczywistego.`, 'Świat każdego gracza zostanie najpierw dograny do chwili zmiany, a potem przesunięty: towar, pieniądze i pojazdy w trasie zostają.');
      lst.push('Godziny szczytu na drogach i pora dnia będą zgodne z zegarem w telefonie.');
    } else if (sel.k === 0) lst.push('Produkcja, pojazdy, koszty i sezon stoją u wszystkich graczy, aż zmienisz tempo.');
    else lst.push(`1 minuta na zegarku = ${kTxt(sel.k)} min gry.`, `Przejazd 2 h trwa ${durTxt(2 * H / sel.k)}, sezon (30 dni gry) — ${durTxt(30 * 24 * H / sel.k)}.`,
      'Zegar gry płynie dalej od obecnej chwili, bez skoku.', `Fabryki gracza, który nie gra, pracują jeszcze ${OFFLINE_MAX_H} h gry (${durTxt(OFFLINE_MAX_H * H / sel.k)} na zegarku), potem śpią; pojazdy jeżdżą dalej.`);
    h += `<div class="card hint" style="margin-top:12px"><b>${sel.m === 'local' ? 'Czas lokalny 1:1' : sel.k === 0 ? 'Pauza' : '1:' + kTxt(sel.k)}</b>${lst.map(x => `<div class="small" style="margin-top:5px">${x}</div>`).join('')}
      <div class="btns"><button class="btn p" data-a="admTset" ${tSame(c, sel) ? 'disabled' : ''}>Zastosuj u wszystkich</button><button class="btn" data-a="admTsel" data-m="">Anuluj</button></div></div>`;
  }
  if ((c.h || []).length) h += `<h2>Ostatnie zmiany</h2><div class="card">${[...c.h].reverse().map(x => `<div class="row news"><span class="grow">${tcTxt(x)}</span><span class="mut small">${dt(x.ts)}</span></div>`).join('')}</div>`;
  return h;
}
function admSetTime(t) {
  if (!DB || !isAdmin() || !t) return;
  const now = Date.now(), g = gNow(), c = TCFG; let nc;
  if (t.m === 'local') { nc = { m: 'local', k: 1, g0: now, r0: now, ep: c.ep || 0, j: c.j || [] }; if (Math.abs(g - now) > 3e4) { nc.ep++; nc.j = [...nc.j, { ep: nc.ep, at: now, from: g, to: now }].slice(-30); } }
  else nc = { m: 'fast', k: t.k, g0: g, r0: now, ep: c.ep || 0, j: c.j || [] };
  nc.h = [...(c.h || []), { m: nc.m, k: nc.k, ts: now }].slice(-8);
  DB.collection('cfg').doc('time').set({ ...nc, by: USER.email, ts: now })
    .then(() => { ADM.tsel = null; ADM.err = ''; toast(`Ustawiono dla wszystkich: ${tcTxt(nc)}`); renderAdmin(); })
    .catch(e => { ADM.err = 'Nie udało się zapisać czasu gry — opublikuj nowe reguły Firestore. (' + (e.code || '') + ')'; renderAdmin(); });
}
setInterval(() => { const a = $('admClk'), b = $('admClk2'); if (a && ADM.on) { a.textContent = fmtT(gNow()); if (b) b.textContent = tDiffTxt(); } }, 1000);
function renderAdmin() {
  if (!ADM.on) return;
  const el = $('adm'), T = [['gracze', 'Gracze'], ['stat', 'Statystyki'], ['miejsca', 'Miejsca'], ['czas', 'Czas gry'], ['zgl', admZglLbl()]];
  const animate = ADM.lastTab !== ADM.tab; ADM.lastTab = ADM.tab;
  let body = '';
  if (ADM.tab === 'gracze') body = `<div class="lsearch"><input id="admQ" data-admq="1" type="search" placeholder="Szukaj: e-mail, firma, prezes" value="${esc(ADM.q)}">
      <select data-in="admSort" style="width:auto">${[['worth', 'Wartość'], ['active', 'Aktywność'], ['new', 'Najnowsi']].map(([k, n]) => `<option value="${k}" ${ADM.sort === k ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
      <div class="mut small" style="margin:4px 2px 8px">${ADM.players.length} graczy z kontem</div><div id="admList"></div>`;
  else if (ADM.tab === 'stat') body = admStats();
  else if (ADM.tab === 'czas') body = admTime();
  else if (ADM.tab === 'zgl') body = admFb();
  else body = admPlaces();
  el.innerHTML = `<div class="adm-top"><div class="grow"><b>Panel administratora</b><div class="mut small">XyxWord · ${esc(VERSION)}</div></div><button class="btn s" data-a="logout">Wyloguj</button></div>
    <div class="au-tabs adm-tabs">${T.map(([k, n]) => `<button class="${ADM.tab === k ? 'on' : ''}" data-a="admTab" data-v="${k}">${n}</button>`).join('')}<i style="left:calc(${T.findIndex(t => t[0] === ADM.tab)} * ${100 / T.length}% + 4px);width:calc(${100 / T.length}% - 8px)"></i></div>
    ${ADM.err ? `<div class="card warn">${esc(ADM.err)}</div>` : ''}<div class="adm-body ${animate ? 'enter' : ''}">${body}</div>`;
  if (ADM.tab === 'gracze') renderAdminList();
  if (ADM.tab === 'miejsca' && $('lmapSlot')) { ui.place = true; mountLM(ADM.cid, ''); }
}
function admPlayer(uid) {
  const p = ADM.players.find(x => x.uid === uid); if (!p) return;
  const rows = [['E-mail', esc(p.email)], ['Firma', esc(p.name)], ['Prezes', esc(p.ceo)], ['Wartość firmy', money(p.worth || 0)], ['Gotówka', money(p.cash || 0)],
    ['Przepływ /h', money(p.inc || 0)], ['Siedziba', `${LOC[p.hl] ? LOC[p.hl].n : '—'} (${(CN[p.hq] || {}).n || '—'})`], ['Trudność', (DIFF[p.diff ?? 1] || {}).n || '—'],
    ['Sezon / dzień gry', `${p.season || 1} / ${Math.floor((p.hour || 0) / 24) + 1}`], ['Punkty prestiżu', p.pp || 0], ['Zakłady (suma poziomów)', `${p.bld || 0} (${p.lvl || 0})`],
    ['Miejscowości / kontynenty', `${p.locs || 0} / ${p.conts || 0}`], ['Licencje (państwa)', p.lic || 0], ['Porty', p.ports || 0], ['Pojazdy / statki', `${p.veh || 0} / ${p.ships || 0}`],
    ['Konto od', dt(p.created)], ['Ostatnio aktywny', `${dt(p.updated)} (${ago(p.updated)})`], ['Wersja / platforma', `${esc(p.ver || '?')} / ${p.plat || '?'}`], ['UID', `<span class="small">${esc(p.uid)}</span>`]];
  $('modal').hidden = false;
  $('modal').innerHTML = `<div class="sheet"><div class="row"><span class="dot" style="background:${esc(p.color || '#888')}"></span><b class="grow" style="font-size:17px">${esc(p.name || 'Gracz')}</b><button class="btn s" data-a="close">Zamknij</button></div>
    <div class="card" style="margin-top:10px"><table><tbody>${rows.map(([k, v]) => `<tr><td class="mut">${k}</td><td class="n">${v}</td></tr>`).join('')}</tbody></table></div></div>`;
}
document.addEventListener('input', e => { const t = e.target; if (t.dataset.admq) { ADM.q = t.value; renderAdminList(); } if (t.dataset.admpq) { ADM.pq = t.value; const r = $('admPR'); if (r) r.innerHTML = admSearch(); } if (t.dataset.ed && ui.ed) ui.ed[t.dataset.ed] = t.value; });
document.addEventListener('change', e => { if (e.target.dataset.fbimg) { fbAddImgs(e.target.files); e.target.value = ''; } if (e.target.dataset.in === 'admSort') { ADM.sort = e.target.value; renderAdminList(); } });

// ================== PĘTLA ==================
initPts();
let acc = 0, prev = performance.now(), n = 0;
function loop() { // co sekundę: symulacja do teraz, animacja pojazdów; render co 5 s
  if (!S || !S.setup || ui.locked || (netGate() && !online())) return;
  const h0 = S.hour; advance(S, gNow()); n++;
  { const ch = new Date(S.clock).getHours(); if (ch !== ui.grpH) { ui.grpH = ch; if ((S.vg || []).length) grpTick(S); } } // harmonogram grup co pełną godzinę zegara gry
  if (!document.hidden) { S.act = S.clock; if (S.zzz) { S.zzz = 0; addNews(S, '🏭 Jesteś w grze — fabryki znów pracują.'); } } // gracz jest — fabryki pracują
  animVeh();
  if (n % 15 === 0) processPend();
  if (n % 30 === 0) save();
  if (ui.seasonEnd) { ui.seasonEnd = false; toast(`Koniec sezonu! Miejsce ${S.lastSeason.pos}, +${S.lastSeason.pp} pkt prestiżu`); }
  const xch = xkTick(S);
  if (n % 5 === 0 || S.hour !== h0 || xch) render(false); else { renderTop(); bshRef(); } // otwarta karta zakładu — ilości na bieżąco, co sekundę
}
document.addEventListener('visibilitychange', () => {
  if (!S) return;
  if (document.hidden) { save(); cloudSave(true); }
  else if (S.setup) { advance(S, gNow()); save(); render(true); }
});
if (VERSION === 'dev') window.__xyx = { get S() { return S; }, render, crFc, crFcAct, aidHourly, crAct, crGen, crMine, crHourly, crF, wcApply, wkTarget, drvTarget, xkTick, xkCands, xkCost, xkLeg, xkVal, plotGeo, pxAdd, unitEcon, buyFrom, sellNPC, contSellers, firmsOf, cxMap, snapCalc, roadNear, setRDF: f => { RDF = f; }, placeBld, pkStat, msgMakeB, msgAnsB, wkTarget, wkWhy, msgCondB, wkDaily, get PKV() { return PKV; }, bumpPK: () => PKV++, fxAuto, buyFrom, firmsOf, imOffers, imQuote, imTick, imBest, onUser, AUP, get au() { return au; }, get ui() { return ui; }, staffNeed, save, offCost, offRent, wkHourly, drvHourly, ktSync, processPend, recvDeliv, ktAi, get KT() { return KT; }, grpTick, drvOn, drvsOf, drvTarget, minW, drvDaily, drvF, sellNPC, ensureL, ctMag, notifPlan, mkOthers, mkFlush, MK, MKP, asleep, firmById, NET, sessClaim, netSet, onUser, planTimes, estRoute, loadMin, get ADM() { return ADM; }, FBMY, openAdmin, listenMyFb, mock: (u, db) => { USER = u; DB = db; ui.bzUnsub = ui.aucUnsub = ui.ktUnsub = ui.prUnsub = null; listenBz(); listenAuc(); listenKt(); listenPr(); }, drvPool, jobsHourly, drvAutoAssign, get PR() { return PR; }, recvPay, bzOpen, aucBuy, get LM() { return LM; }, tc: c => { if (c) TCFG = { ...TC0, ...c }; return TCFG; }, loanTake, loanDaily, loanPart, loanClose, lAheadN, seize, bzEst, bzPic, bzList, bzMine, grantApply, grantTick, loanMax, crGrade, debt, daily, plotCost, pLvCost, magUpCost, MAGC, garUpP, lvCost, landOf, m2Of, licCost, worth, pVal, garCost, pSizeCost, VEH, rate, timeSync, gNow, openAdmin, renderAdmin, ADM, finSum, capQ, OPEX, lBase, firmsOf, fPrice, taxOf, LD, fDepth, nBuy, popOf, LOC, cpf, distF, gCost, buyers, townsNear, revEst, price, locF, MADE, advance, firmsOf, offersOf, stores, fetchRoute, parseSave, newState, LOCS, B, G, netH, lvCost, cumCost, vOut, vIn, SC, hour: n => { for (let i = 0; i < n; i++) hour(S); render(true); } };
registerCustom(null);
let LISTEN = false; // ciężkie nasłuchy dopiero po wczytaniu firmy — żeby pobranie zapisu z chmury nie stało w kolejce
function bootListen() { if (LISTEN || !FB) return; LISTEN = true; listenBld(); listenOrders(); listenOffers(); listenAuc(); listenBz(); listenKt(); listenPr(); }
if (FB) { au.mode = 'wait'; renderAuth(); firebase.auth().onAuthStateChanged(onUser); listenPlaces(); listenTime(); setTimeout(bootListen, 20000);
  setInterval(() => { if (!S && au.mode === 'wait' && !$('auth').hidden) renderAuth(); }, 1000); }
else renderAuth();
setInterval(loop, 1000);
setInterval(() => { if (S && S.setup && TCFG.m !== 'local' && TCFG.k >= 5) animVeh(); }, 250); // przy szybkim czasie pojazdy płynniej
checkUpdate(false);
setInterval(() => checkUpdate(false), 5 * 60 * 1000);
document.addEventListener('visibilitychange', () => { if (document.hidden) return; if (ui.dl && ui.dl.st === 'perm') runUpdate(); else checkUpdate(false); });
})();
