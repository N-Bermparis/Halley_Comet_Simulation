/* Where everything is.
 *
 * Halley    : states from NASA/JPL Horizons (data/halley.js). Between two of them the comet
 *             follows a Kepler orbit from each side, and the two answers are blended.
 *             Checked against a separate integration from 1984 to 2064: within 0.00001 au
 *             inside 3 au of the Sun, and never worse than 0.0012 au.
 * Planets   : JPL's "Approximate Positions of the Planets" (E. M. Standish).
 *
 * Positions are heliocentric, ecliptic of J2000, in au. Times are Julian dates.
 */
(function (root) {
  'use strict';

  const DEG = Math.PI / 180;
  const AU_KM = 149597870.7;
  const LIGHT_DAYS_PER_AU = 499.00478 / 86400;
  const GM_SUN = 0.01720209895 ** 2; // au^3 / day^2
  const OBLIQUITY = 84381.448 / 3600 * DEG;
  const COS_E = Math.cos(OBLIQUITY), SIN_E = Math.sin(OBLIQUITY);

  // ---------------------------------------------------------------- vectors
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const len = a => Math.sqrt(dot(a, a));
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = a => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

  // ---------------------------------------------------------------- time
  const jdFromDate = ms => ms / 86400000 + 2440587.5;
  const dateFromJd = jd => new Date((jd - 2440587.5) * 86400000);
  // TDB minus UTC in days. Leap seconds after 2026 are unknown, so today's value is kept.
  const LEAPS = [[2445516.5, 22], [2446247.5, 23], [2447161.5, 24], [2447892.5, 25], [2448257.5, 26], [2448804.5, 27],
    [2449169.5, 28], [2449534.5, 29], [2450083.5, 30], [2450630.5, 31], [2451179.5, 32], [2453736.5, 33],
    [2454832.5, 34], [2456109.5, 35], [2457204.5, 36], [2457754.5, 37]];
  function tdb(jdUtc) {
    let leap = 22;
    for (const [from, n] of LEAPS) if (jdUtc >= from) leap = n;
    return jdUtc + (leap + 32.184) / 86400;
  }

  // ---------------------------------------------------------------- two-body motion
  // Move a state by dt days around a mass "mu", for any kind of conic (universal variables).
  function propagate(p, v, dt, mu) {
    const r0 = len(p), sq = Math.sqrt(mu), rv = dot(p, v) / sq, alpha = 2 / r0 - dot(v, v) / mu;
    let x = Math.abs(alpha) > 1e-7 ? sq * dt * Math.abs(alpha) : sq * dt / r0;
    if (Math.abs(x) > 8 * Math.sqrt(r0) + 1e-9) x = sq * dt / r0;
    let c = 0.5, s = 1 / 6;
    for (let i = 0; i < 60; i++) {
      const z = alpha * x * x;
      if (z > 1e-5) { const q = Math.sqrt(z); c = (1 - Math.cos(q)) / z; s = (q - Math.sin(q)) / (z * q); }
      else if (z < -1e-5) { const q = Math.sqrt(-z); c = (Math.cosh(q) - 1) / -z; s = (Math.sinh(q) - q) / (-z * q); }
      else { c = 0.5 - z / 24; s = 1 / 6 - z / 120; }
      const f = rv * x * x * c + (1 - alpha * r0) * x * x * x * s + r0 * x - sq * dt;
      const df = rv * x * (1 - z * s) + (1 - alpha * r0) * x * x * c + r0;
      const step = f / df;
      x -= step;
      if (Math.abs(step) < 1e-11 * (1 + Math.abs(x))) break;
    }
    const z = alpha * x * x, f = 1 - x * x / r0 * c, g = dt - x * x * x * s / sq;
    const q = [f * p[0] + g * v[0], f * p[1] + g * v[1], f * p[2] + g * v[2]], r = len(q);
    const fd = sq / (r * r0) * x * (z * s - 1), gd = 1 - x * x / r * c;
    return { p: q, v: [fd * p[0] + gd * v[0], fd * p[1] + gd * v[1], fd * p[2] + gd * v[2]] };
  }

  // ---------------------------------------------------------------- the comet
  const states = root.HALLEY.states.slice();
  const first = () => states[0][0], last = () => states[states.length - 1][0];

  function addState(s) { // a fresh state from JPL joins the table
    const i = states.findIndex(q => q[0] >= s[0]);
    if (i < 0) return;
    if (Math.abs(states[i][0] - s[0]) < 0.02) states[i] = s;
    else if (i > 0 && Math.abs(states[i - 1][0] - s[0]) < 0.02) states[i - 1] = s;
    else states.splice(i, 0, s);
  }

  function halley(jd) { // jd in TDB
    let lo = 0, hi = states.length - 1;
    const t = Math.min(Math.max(jd, states[0][0]), states[hi][0]);
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (states[mid][0] <= t) lo = mid; else hi = mid; }
    const a = states[lo], b = states[hi], u = (t - a[0]) / (b[0] - a[0]);
    const w = u * u * u * (u * (6 * u - 15) + 10);
    const A = propagate([a[1], a[2], a[3]], [a[4], a[5], a[6]], t - a[0], GM_SUN);
    const B = propagate([b[1], b[2], b[3]], [b[4], b[5], b[6]], t - b[0], GM_SUN);
    const mix = (x, y) => [0, 1, 2].map(i => x[i] * (1 - w) + y[i] * w);
    return { p: mix(A.p, B.p), v: mix(A.v, B.v) };
  }

  // ---------------------------------------------------------------- planets
  // a, e, i, mean longitude, longitude of perihelion, node; then the change per century
  const ELEMENTS = {
    Mercury: [[.38709927, .20563593, 7.00497902, 252.25032350, 77.45779628, 48.33076593], [.00000037, .00001906, -.00594749, 149472.67411175, .16047689, -.12534081]],
    Venus: [[.72333566, .00677672, 3.39467605, 181.97909950, 131.60246718, 76.67984255], [.00000390, -.00004107, -.00078890, 58517.81538729, .00268329, -.27769418]],
    Earth: [[1.00000261, .01671123, -.00001531, 100.46457166, 102.93768193, 0], [.00000562, -.00004392, -.01294668, 35999.37244981, .32327364, 0]],
    Mars: [[1.52371034, .09339410, 1.84969142, -4.55343205, -23.94362959, 49.55953891], [.00001847, .00007882, -.00813131, 19140.30268499, .44441088, -.29257343]],
    Jupiter: [[5.20288700, .04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909], [-.00011607, -.00013253, -.00183714, 3034.74612775, .21252668, .20469106]],
    Saturn: [[9.53667594, .05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448], [-.00125060, -.00050991, .00193609, 1222.49362201, -.41897216, -.28867794]],
    Uranus: [[19.18916464, .04725744, .77263783, 313.23810451, 170.95427630, 74.01692503], [-.00196176, -.00004397, -.00242939, 428.48202785, .40805281, .04240589]],
    Neptune: [[30.06992276, .00859048, 1.77004347, -55.12002969, 44.96476227, 131.78422574], [.00026291, .00005105, .00035372, 218.45945325, -.32241464, -.00508664]],
  };

  function orbitOf(name, jd) {
    const [e0, rate] = ELEMENTS[name], T = (jd - 2451545) / 36525;
    const [a, e, i, L, w, O] = e0.map((v, k) => v + rate[k] * T);
    const o = (w - O) * DEG, n = O * DEG, I = i * DEG;
    const co = Math.cos(o), so = Math.sin(o), cn = Math.cos(n), sn = Math.sin(n), ci = Math.cos(I), si = Math.sin(I);
    const P = [co * cn - so * sn * ci, co * sn + so * cn * ci, so * si];
    const Q = [-so * cn - co * sn * ci, -so * sn + co * cn * ci, co * si];
    const at = E => {
      const x = a * (Math.cos(E) - e), y = a * Math.sqrt(1 - e * e) * Math.sin(E);
      return [P[0] * x + Q[0] * y, P[1] * x + Q[1] * y, P[2] * x + Q[2] * y];
    };
    const M = (((L - w) % 360 + 540) % 360 - 180) * DEG;
    return { at, e, M };
  }
  function planet(name, jd) {
    const { at, e, M } = orbitOf(name, jd);
    let E = M + e * Math.sin(M);
    for (let k = 0; k < 8; k++) E -= (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
    return at(E);
  }
  function planetPath(name, jd, count) {
    const { at } = orbitOf(name, jd);
    return Array.from({ length: count + 1 }, (_, k) => at(k / count * 2 * Math.PI));
  }

  // ---------------------------------------------------------------- the sky from Earth
  const toEquator = p => [p[0], COS_E * p[1] - SIN_E * p[2], SIN_E * p[1] + COS_E * p[2]];
  const toEcliptic = p => [p[0], COS_E * p[1] + SIN_E * p[2], -SIN_E * p[1] + COS_E * p[2]];
  const radec = p => { const q = toEquator(p); return [((Math.atan2(q[1], q[0]) / DEG) + 360) % 360, Math.asin(q[2] / len(q)) / DEG]; };
  const fromRadec = (ra, dec) => toEcliptic([Math.cos(dec * DEG) * Math.cos(ra * DEG), Math.cos(dec * DEG) * Math.sin(ra * DEG), Math.sin(dec * DEG)]);

  // Precession from J2000 to the date (IAU 1976), as a row-major matrix on equatorial vectors.
  function precession(jd) {
    const T = (jd - 2451545) / 36525, as = DEG / 3600;
    const z1 = (2306.2181 * T + .30188 * T * T) * as, z2 = (2306.2181 * T + 1.09468 * T * T) * as, th = (2004.3109 * T - .42665 * T * T) * as;
    const c1 = Math.cos(z1), s1 = Math.sin(z1), c2 = Math.cos(z2), s2 = Math.sin(z2), ct = Math.cos(th), st = Math.sin(th);
    return [[c1 * ct * c2 - s1 * s2, -s1 * ct * c2 - c1 * s2, -st * c2], [c1 * ct * s2 + s1 * c2, -s1 * ct * s2 + c1 * c2, -st * s2], [c1 * st, -s1 * st, ct]];
  }
  const siderealDegrees = (jdUtc, lon) => (280.46061837 + 360.98564736629 * (jdUtc - 2451545) + lon) % 360;

  // Three unit vectors, in ecliptic J2000 axes, that point north, east and up at a place on Earth.
  function horizon(jdUtc, lat, lon) {
    const s = siderealDegrees(jdUtc, lon) * DEG, f = lat * DEG, m = precession(jdUtc);
    const back = q => toEcliptic([0, 1, 2].map(i => m[0][i] * q[0] + m[1][i] * q[1] + m[2][i] * q[2]));
    return {
      up: back([Math.cos(f) * Math.cos(s), Math.cos(f) * Math.sin(s), Math.sin(f)]),
      north: back([-Math.sin(f) * Math.cos(s), -Math.sin(f) * Math.sin(s), Math.cos(f)]),
      east: back([-Math.sin(s), Math.cos(s), 0]),
    };
  }
  function altaz(dir, h) {
    const d = unit(dir);
    return { alt: Math.asin(Math.max(-1, Math.min(1, dot(d, h.up)))) / DEG, az: (Math.atan2(dot(d, h.east), dot(d, h.north)) / DEG + 360) % 360 };
  }

  // The comet as seen from Earth: where it was when the light we see left it.
  function halleyFromEarth(jdUtc) {
    const t = tdb(jdUtc), earth = planet('Earth', t);
    let delay = 0, d;
    for (let k = 0; k < 3; k++) { d = sub(halley(t - delay).p, earth); delay = len(d) * LIGHT_DAYS_PER_AU; }
    return { dir: d, distance: len(d), lightDays: delay };
  }

  function constellation(ra, dec) {
    if (!root.SKY) return '';
    for (const [id, ring] of root.SKY.bounds) {
      let inside = false, turn = 0;
      const n = ring.length / 2, x = [];
      for (let i = 0; i < n; i++) { // unwrap right ascension around the point
        let v = ring[2 * i]; v = ((v - ra + 540) % 360 + 360) % 360 - 180;
        if (i) { while (v - x[i - 1] > 180) v -= 360; while (v - x[i - 1] < -180) v += 360; }
        x.push(v);
      }
      turn = Math.round((x[n - 1] - x[0]) / 360);
      if (turn) continue; // the two polar constellations are handled below
      for (const shift of [-360, 0, 360]) for (let i = 0, j = n - 1; i < n; j = i++) {
        const yi = ring[2 * i + 1], yj = ring[2 * j + 1], xi = x[i] + shift, xj = x[j] + shift;
        if ((yi > dec) !== (yj > dec) && 0 < (xj - xi) * (dec - yi) / (yj - yi) + xi) inside = !inside;
      }
      if (inside) return id;
    }
    return dec > 0 ? 'UMi' : 'Oct';
  }

  // JPL's magnitude model for 1P/Halley: total light near the Sun, bare nucleus far away.
  function magnitudes(r, delta, phaseDeg) {
    const d = 5 * Math.log10(delta), l = Math.log10(r);
    return { total: 5.5 + d + 8 * l, nucleus: 13.6 + d + 5 * l + 0.03 * phaseDeg };
  }

  // How fast water ice boils off, relative to 1 au (Marsden's law, with JPL's constants for Halley).
  const outgassing = r => .1112620426 * (r / 2.808) ** -2.15 * (1 + (r / 2.808) ** 5.093) ** -4.6142;

  // The perihelion nearest to a guess, found by looking for the smallest distance.
  function perihelionNear(jd) {
    let a = jd - 200, b = jd + 200;
    for (let i = 0; i < 80; i++) {
      const m1 = a + (b - a) / 3, m2 = b - (b - a) / 3;
      if (len(halley(m1).p) < len(halley(m2).p)) b = m2; else a = m1;
    }
    return (a + b) / 2;
  }

  root.EPH = {
    DEG, AU_KM, GM_SUN, dot, len, sub, cross, unit, jdFromDate, dateFromJd, tdb, propagate, halley, addState, first, last,
    planet, planetPath, PLANETS: Object.keys(ELEMENTS), toEcliptic, radec, fromRadec, horizon, altaz, halleyFromEarth,
    constellation, magnitudes, outgassing, perihelionNear,
  };
})(typeof window === 'undefined' ? globalThis : window);
