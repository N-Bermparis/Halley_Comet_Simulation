/* Clock, controls, readouts and labels. */
(function () {
  'use strict';
  const E = window.EPH, S = window.SCENE, B = window.BOOK, $ = id => document.getElementById(id), DEG = E.DEG;

  const PLACES = [['Athens', 37.98, 23.73, 'Europe/Athens'], ['Patras', 38.25, 21.73, 'Europe/Athens'], ['Thessaloniki', 40.64, 22.94, 'Europe/Athens'], ['London', 51.51, -.13, 'Europe/London'],
    ['Paris', 48.86, 2.35, 'Europe/Paris'], ['New York', 40.71, -74.01, 'America/New_York'], ['Los Angeles', 34.05, -118.24, 'America/Los_Angeles'], ['São Paulo', -23.55, -46.63, 'America/Sao_Paulo'],
    ['Cape Town', -33.92, 18.42, 'Africa/Johannesburg'], ['Delhi', 28.61, 77.21, 'Asia/Kolkata'], ['Tokyo', 35.68, 139.69, 'Asia/Tokyo'], ['Sydney', -33.87, 151.21, 'Australia/Sydney']]
    .map(([name, lat, lon, zone]) => ({ name, lat, lon, zone }));
  const HOME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
  const NAME = Object.fromEntries(window.SKY.constellations.map(c => [c[0], c[1]]));

  const store = { get(k) { try { return JSON.parse(localStorage.getItem('halley.' + k)); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem('halley.' + k, JSON.stringify(v)); } catch (e) { /* private window */ } } };
  const nowJd = () => E.jdFromDate(Date.now());
  const FIRST = E.first() + 80, LAST = E.last() - 1; // leave room for the dust of the 75 days before
  const PERI = [E.perihelionNear(2446470), E.perihelionNear(2474034)];

  const state = { jd: nowJd(), live: true, playing: true, rate: 1 / 86400, place: null, fade: 1, book: null, opened: nowJd(), nasa: null };
  let drawing = false, clock = 0, dpr = Math.min(window.devicePixelRatio || 1, 2), slow = 0;

  // ================================================================ numbers and dates
  const num = (x, d) => x.toLocaleString('en-GB', { minimumFractionDigits: d, maximumFractionDigits: d });
  const when = (jd, o) => new Intl.DateTimeFormat('en-GB', Object.assign({ timeZone: state.place.zone }, o)).format(E.dateFromJd(jd));
  const day = jd => when(jd, { day: 'numeric', month: 'short', year: 'numeric' }), hour = jd => when(jd, { hour: '2-digit', minute: '2-digit' });
  const point = az => COMPASS[Math.round(az / 45) % 8];

  function sunAlt(jd, h) { return E.altaz(E.planet('Earth', E.tdb(jd)).map(x => -x), h).alt; }
  // The darkest, highest moment to look within some days. "bright" also counts how bright the comet is.
  function bestTime(from, days, bright) {
    let best = null;
    for (let jd = from; jd < from + days; jd += 1 / 144) {
      const h = E.horizon(jd, state.place.lat, state.place.lon); if (sunAlt(jd, h) > -12) continue;
      const o = E.halleyFromEarth(jd), a = E.altaz(o.dir, h);
      const score = a.alt - (bright ? 9 * E.magnitudes(E.len(E.halley(E.tdb(jd)).p), o.distance, 0).total : 0);
      if (!best || score > best.score) best = { jd, alt: a.alt, az: a.az, score };
    }
    return best;
  }

  // ================================================================ readouts
  function describe(r, rdot, tdb) {
    const p = PERI.reduce((a, b) => Math.abs(b - tdb) < Math.abs(a - tdb) ? b : a);
    if (Math.abs(p - tdb) < 4) return 'Rounding the Sun';
    if (r > 35.05) return 'Turning at the far end';
    if (rdot < 0) return r > 6 ? 'Falling back towards the Sun' : 'Racing in towards the Sun';
    return r > 6 ? 'Climbing away from the Sun' : 'Heading out again';
  }
  const zone = r => r > 30.1 ? 'beyond Neptune' : r > 19.2 ? 'between Uranus and Neptune' : r > 9.5 ? 'between Saturn and Uranus' : r > 5.2 ? 'between Jupiter and Saturn' : r > 1.52 ? 'between Mars and Jupiter' : r > 1 ? 'between Earth and Mars' : r > .72 ? 'between Venus and Earth' : 'inside the orbit of Venus';
  function eye(m) { return m < 0 ? 'one of the brightest things in the night sky' : m < 3.5 ? 'easy to see without a telescope' : m < 6 ? 'visible to the eye in a dark sky' : m < 10 ? 'needs binoculars' : m < 16 ? 'needs a telescope' : m < 25 ? 'needs a large observatory' : 'at the limit of the largest telescopes'; }
  const duration = days => { days = Math.abs(days); const y = Math.floor(days / 365.25), d = Math.floor(days - y * 365.25); return y ? `${y} years ${d} days` : d > 1 ? `${d} days` : `${num(days * 24, 0)} hours`; };

  let bestKey = '', best = null, sky = null;
  function readouts() {
    const t = E.tdb(state.jd), c = E.halley(t), r = E.len(c.p), v = E.len(c.v), rdot = E.dot(c.p, c.v) / r, o = E.halleyFromEarth(state.jd);
    const earth = E.planet('Earth', t), phase = Math.acos(E.dot(E.unit(c.p), E.unit(E.sub(c.p, earth)))) / DEG, m = E.magnitudes(r, o.distance, phase);
    const h = E.horizon(state.jd, state.place.lat, state.place.lon), a = E.altaz(o.dir, h), eq = E.radec(o.dir), light = o.lightDays * 24;
    const active = r < 7, mag = active ? m.total : m.nucleus;
    sky = { a, mag, active, con: E.constellation(...eq) };

    $('status').textContent = describe(r, rdot, t);
    $('far').innerHTML = `${num(r, 2)}<small>au from the Sun</small>`;
    $('farnote').textContent = `${num(r * E.AU_KM / 1e6, 0)} million km, ${zone(r)}`;
    $('earth').innerHTML = `${num(o.distance, 3)} au<small>light takes ${light >= 1 ? `${Math.floor(light)} h ${Math.round(light % 1 * 60) % 60} min` : `${num(light * 60, 1)} min`}</small>`;
    $('pace').innerHTML = `${num(v * E.AU_KM / 86400, v > .003 ? 1 : 2)} km/s<small>${rdot < 0 ? 'closing in' : 'moving away'} at ${num(Math.abs(rdot) * E.AU_KM / 86400, 2)} km/s</small>`;
    $('heading').textContent = 'towards ' + (NAME[E.constellation(...E.radec(c.v))] || '');
    $('bright').innerHTML = `magnitude ${num(mag, 1)}<small>${eye(mag)}</small>`;
    const p = PERI.find(x => x > t - 1) || PERI[1];
    $('next').innerHTML = `${E.dateFromJd(p).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}<small>${p > t ? 'in ' + duration(p - t) : duration(p - t) + ' ago'}</small>`;

    $('look').textContent = `${a.alt > 0 ? `${Math.round(a.alt)}° up in the ${point(a.az)}` : `Below the ${point(a.az)}ern horizon`}, in ${NAME[sky.con] || ''}.`;
    $('needle').setAttribute('transform', `rotate(${a.az.toFixed(1)} 70 70)`);
    $('ray').setAttribute('transform', `rotate(${(-Math.max(a.alt, -11)).toFixed(1)} 22 96)`); $('ray').style.opacity = a.alt > 0 ? 1 : .35;
    $('height').textContent = a.alt > 0 ? `${num(a.alt, 1)}° up` : `${num(-a.alt, 1)}° below`;
    const key = [Math.floor(state.jd * (state.rate > .1 && state.playing && !state.live ? .2 : 24)), state.place.lat, state.place.lon].join();
    if (key !== bestKey) {
      bestKey = key; best = bestTime(state.jd, 1, false);
      if (best && best.alt > 1) { $('best').innerHTML = `Highest in the dark at ${hour(best.jd)}, ${Math.round(best.alt)}° up in the ${point(best.az)}. <button type="button">Go there</button>`; $('best').firstElementChild.onclick = () => { jump(best.jd); view('sky'); }; }
      else $('best').textContent = best ? 'It stays below the horizon all night.' : 'No dark sky here in the next 24 hours.';
    }
    $('now').setAttribute('aria-pressed', state.live);
  }

  function tick() { // things that change every frame
    const o = { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }; if (state.rate < .01 || !state.playing) o.second = '2-digit';
    $('clock').innerHTML = `<b>${when(state.jd, o)}</b> ${state.place.name ? 'in ' + state.place.name : 'your time'}${state.live ? ', live' : ''}`;
    const at = (state.jd - FIRST) / (LAST - FIRST);
    if (!drag) $('time').value = Math.round(at * 10000);
    $('time').style.setProperty('--at', at * 100 + '%');
    if (state.live) $('moved').textContent = `It has moved ${num(E.len(E.halley(E.tdb(state.jd)).v) * (state.jd - state.opened) * E.AU_KM, 0)} km since you opened this page.`;
    $('moved').hidden = !state.live;
    $('nucleus').hidden = S.view.mode !== 'comet' || (S.view.focus === 'Halley' && S.view.dist < 1e-5);
  }

  // ================================================================ labels
  const pool = new Map();
  function label(id, cls, text, x, y, shown, click) {
    let el = pool.get(id);
    if (!shown) { if (el && el.shown) { el.node.style.display = 'none'; el.shown = false; } return; }
    if (!el) { const node = document.createElement(click ? 'button' : 'span'); node.className = cls; if (click) node.onclick = click; $('labels').append(node); el = { node, shown: true }; pool.set(id, el); }
    if (el.text !== text) { el.node.textContent = el.text = text; el.w = el.node.offsetWidth || text.length * 8; }
    if (!el.shown) { el.node.style.display = ''; el.shown = true; el.w = el.node.offsetWidth; }
    el.node.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
    return el;
  }
  function labels(p) {
    const W = $('stage').clientWidth, H = $('stage').clientHeight, taken = [], top = $('views').getBoundingClientRect().bottom - $('stage').getBoundingClientRect().top;
    const free = (x, y, w, h) => { if (x < 4 || y < 4 || x + w > W - 4 || y + h > H - 4) return false; for (const t of taken) if (x < t[0] + t[2] && x + w > t[0] && y < t[1] + t[3] && y + h > t[1]) return false; taken.push([x, y, w, h]); return true; };
    taken.push([0, 0, Math.min(330, W), top + 6]);
    for (const el of $('tools').children) taken.push([el.offsetLeft + 16, $('tools').offsetTop + el.offsetTop, el.offsetWidth, el.offsetHeight]);
    const order = ['Halley', 'Sun', 'Jupiter', 'Saturn', 'Uranus', 'Neptune', 'Earth', 'Venus', 'Mars', 'Mercury'];
    for (const name of order) {
      const b = p.bodies[name], main = name === 'Halley';
      let text = name;
      if (main && p.sky && sky) text = sky.a.alt < 0 ? 'Halley, below the horizon' : sky.active ? 'Halley' : 'Halley is here, too faint to see';
      const w = pool.get(name) && pool.get(name).w || text.length * 9, x = b && b.x + Math.min(b.r, 260) * .72 + 8, y = b && (main && sky && sky.active && b.r < 30 ? b.y + 10 : b.y - Math.min(b.r, 200) * .72 - 22);
      let ok = b && b.front && b.x > -20 && b.x < W + 20 && b.y > -20 && b.y < H + 20 && !(p.sky && !main && b.down);
      if (ok && !main && p.bodies.Sun.front && name !== 'Sun' && Math.hypot(b.x - p.bodies.Sun.x, b.y - p.bodies.Sun.y) < 26) ok = false;
      if (ok && p.sky && !main && p.h && !aboveGround(name, p)) ok = false;
      if (ok) ok = free(x, y, w, 22);
      label(name, main ? 'body main' : 'body', text, x || 0, y || 0, ok, () => { S.focusOn(name, state.jd); });
    }
    const sun = p.bodies.Sun, lost = !p.sky && !(sun.front && sun.x > 0 && sun.x < W && sun.y > 0 && sun.y < H); // the Sun is out of the picture: say where
    let ex = 0, ey = 0;
    if (lost) { const cx = W / 2, cy = H / 2, dx = (sun.x - cx) * (sun.front ? 1 : -1), dy = (sun.y - cy) * (sun.front ? 1 : -1), k = Math.min((cx - 76) / Math.abs(dx || 1), (cy - 90) / Math.abs(dy || 1)); ex = Math.abs(dx) > Math.abs(dy) * .4 ? (dx > 0 ? W - 104 : 12) : cx + dx * k - 46; ey = cy + dy * k - 11; }
    label('sunward', 'way', 'Sun this way', ex, ey, lost && free(ex, ey, 100, 22));
    const A = p.arrow; let okA = A && A.front && free(A.x + 10, A.y - 10, 150, 20);
    label('way', 'way', 'heading this way', A ? A.x + 10 : 0, A ? A.y - 12 : 0, okA);
    for (let i = 0; i < 8; i++) {
      let ok = p.sky, q = null;
      if (ok) { const z = i * 45 * DEG; q = p.spot([0, 1, 2].map(k => Math.cos(z) * p.h.north[k] + Math.sin(z) * p.h.east[k] - .035 * p.h.up[k])); ok = q.front && free(q.x - 12, q.y - 10, 26, 22); }
      label('dir' + i, 'dir', ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][i], q ? q.x - 8 : 0, q ? q.y - 12 : 0, ok);
    }
    const names = $('constellations').checked, dark = !p.sky || p.sunAlt < -8;
    for (const s of STARS) { const q = p.sky && dark ? p.spot(s.d) : null; label('s' + s.name, 'star', s.name, q ? q.x + 7 : 0, q ? q.y - 8 : 0, q && q.front && E.dot(s.d, p.h.up) > .03 && S.view.fov < 75 && free(q.x + 6, q.y - 8, s.name.length * 7, 18)); }
    for (const c of CONS) { const q = names && dark ? p.spot(p.sky ? c.d : c.d.map(x => x * 1e9)) : null; label('c' + c.id, 'con', c.name, q ? q.x - c.name.length * 3.4 : 0, q ? q.y - 8 : 0, q && q.front && (!p.sky || E.dot(c.d, p.h.up) > .06) && free(q.x - c.name.length * 3.4, q.y - 8, c.name.length * 7.4, 18)); }
  }
  const CONS = window.SKY.constellations.filter(c => c[4] <= 3).sort((a, b) => a[4] - b[4]).map(c => ({ id: c[0], name: c[1], d: E.fromRadec(c[2], c[3]) }));
  const STARS = window.SKY.names.map(s => ({ name: s[0], d: E.fromRadec(s[1], s[2]) }));
  function aboveGround(name, p) { const t = E.tdb(state.jd), e = E.planet('Earth', t); return E.dot(E.sub(name === 'Sun' ? [0, 0, 0] : E.planet(name, t), e), p.h.up) > 0; }

  // ================================================================ controls
  function view(mode, instant) {
    const go = () => { S.setMode(mode, state.jd, state.place, instant ? 0 : 2.6); document.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-current', b.dataset.view === mode)); $('guides').parentElement.hidden = mode === 'sky'; };
    if (instant || (mode === 'sky') === (S.view.mode === 'sky')) return go();
    fadeTo = { v: 0, then: () => { go(); fadeTo = { v: 1 }; } };
  }
  let fadeTo = null;
  function jump(jd, live) { state.live = !!live; state.jd = Math.min(Math.max(jd, FIRST), LAST); if (live) speed(0); readouts(); }
  function speed(i) { $('speed').selectedIndex = i; state.rate = +$('speed').value; }
  function playing(on) { state.playing = on; $('play').textContent = on ? 'Pause' : 'Play'; if (!on) state.live = false; }
  function visit(jd, range) { // one of the date buttons
    state.book = null;
    if (S.view.mode === 'sky' && range) { const b = bestTime(range[0], range[1], true); if (b) jd = b.jd; }
    jump(jd, !range); playing(true); if (range) speed(S.view.mode === 'sky' ? 0 : S.view.mode === 'orbit' ? 2 : 1);
    if (S.view.mode === 'sky') S.aim(state.jd, state.place); else S.setMode(S.view.mode, state.jd, state.place, 2.6);
    readouts();
  }
  document.querySelectorAll('[data-view]').forEach(b => b.onclick = () => view(b.dataset.view));
  $('now').onclick = () => visit(nowJd());
  $('j1986').onclick = () => visit(2446503.5, [2446498.5, 40]);    // 14 March 1986, the night Giotto flew past
  $('j2061').onclick = () => visit(2474035.0, [2474028.5, 45]);
  $('play').onclick = () => { if (!state.playing && state.jd >= LAST) state.jd = nowJd(); playing(!state.playing); readouts(); };
  $('speed').onchange = () => { state.rate = +$('speed').value; if ($('speed').selectedIndex) state.live = false; if (!state.playing) playing(true); };
  $('nucleus').onclick = () => S.focusOn('Nucleus', state.jd);
  let drag = false;
  $('time').oninput = e => { drag = true; state.live = false; state.jd = FIRST + e.target.value / 10000 * (LAST - FIRST); };
  $('time').onchange = () => { drag = false; };
  $('centre').onclick = () => { state.book = null; if (S.view.mode === 'sky') S.aim(state.jd, state.place); else if (S.view.mode === 'orbit') S.setMode('orbit', state.jd, state.place, 1.6); else S.setMode('comet', state.jd, state.place, 1.6); };

  // the place on Earth
  function choose(p, keep) { state.place = p; $('coords').hidden = !!p.name; if (!p.name) { $('lat').value = p.lat; $('lon').value = p.lon; } if (keep) store.set('place', p); bestKey = ''; if (S.view.mode === 'sky' && drawing) S.aim(state.jd, p); if (drawing) readouts(); }
  $('place').innerHTML = PLACES.map((p, i) => `<option value="${i}">From ${p.name}</option>`).join('') + '<option value="own">From my own coordinates</option>';
  $('place').onchange = e => choose(e.target.value === 'own' ? { lat: state.place.lat, lon: state.place.lon, zone: HOME_ZONE } : PLACES[+e.target.value], true);
  for (const id of ['lat', 'lon']) $(id).onchange = () => { const lat = Math.min(Math.max(parseFloat($('lat').value) || 0, -90), 90), lon = Math.min(Math.max(parseFloat($('lon').value) || 0, -180), 180); choose({ lat, lon, zone: HOME_ZONE }, true); };
  const saved = store.get('place'), known = saved && PLACES.findIndex(p => p.name === saved.name);
  if (saved && !saved.name && isFinite(saved.lat) && isFinite(saved.lon)) { $('place').value = 'own'; choose({ lat: +saved.lat, lon: +saved.lon, zone: HOME_ZONE }); }
  else { const i = saved && known >= 0 ? known : Math.max(PLACES.findIndex(p => p.zone === HOME_ZONE), 0); $('place').value = i; choose(PLACES[i]); }

  // looking around
  const canvas = $('view'), touches = new Map(); let pinch = 0;
  canvas.onpointerdown = e => { canvas.setPointerCapture(e.pointerId); touches.set(e.pointerId, [e.clientX, e.clientY]); pinch = 0; };
  canvas.onpointermove = e => {
    const p = touches.get(e.pointerId); if (!p) return;
    if (touches.size === 1) S.rotate(e.clientX - p[0], e.clientY - p[1]);
    p[0] = e.clientX; p[1] = e.clientY;
    if (touches.size === 2) { const [a, b] = [...touches.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) S.zoom((pinch / d) ** 1.6); pinch = d; }
  };
  canvas.onpointerup = canvas.onpointercancel = e => { touches.delete(e.pointerId); pinch = 0; };
  canvas.addEventListener('wheel', e => { e.preventDefault(); S.zoom(Math.exp(Math.max(-80, Math.min(80, e.deltaY * (e.deltaMode ? 20 : 1))) * .006)); }, { passive: false });
  canvas.onkeydown = e => { const k = { ArrowLeft: [30, 0], ArrowRight: [-30, 0], ArrowUp: [0, 30], ArrowDown: [0, -30] }[e.key]; if (k) S.rotate(...k); else if (e.key === '+' || e.key === '=') S.zoom(.8); else if (e.key === '-') S.zoom(1.25); else if (e.key === ' ') $('play').click(); else return; e.preventDefault(); };

  $('years').innerHTML = [[2446470, '1986'], [2451544.5, '2000', 1], [2456658.5, '2014', 1], [2460287, '2023, farthest', 1], [2466154.5, '2040'], [2470000, '2050', 1], [2474034, '2061']].map(([jd, t, less]) => `<span class="${less ? 'less' : ''}" style="left:${(jd - FIRST) / (LAST - FIRST) * 100}%">${t}</span>`).join('');

  // ================================================================ the book
  let month = 0, bookTimer = 0;
  function step() {
    const m = B.months[month], jd = B.jdOf(m.year); B.screen($('crt'), month);
    $('bmonth').textContent = E.dateFromJd(jd).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' }); $('bstep').textContent = `step ${month + 1} of 13`;
    $('bbook').textContent = num(m.r, 3) + ' au'; $('bnasa').textContent = num(E.len(E.halley(jd).p), 3) + ' au';
    month = (month + 1) % B.months.length;
  }
  $('openbook').onclick = () => { month = 0; step(); $('book').showModal(); bookTimer = setInterval(step, 900); };
  $('book').onclose = () => clearInterval(bookTimer);
  $('closebook').onclick = () => $('book').close();
  $('overlay').onclick = () => { $('book').close(); state.jd = B.jdOf(1985.95); state.live = false; playing(true); speed(2); view('orbit'); state.book = B.parabola(); readouts(); };

  // ================================================================ data
  function source(text) { $('source').innerHTML = `${text} <a href="https://ssd.jpl.nasa.gov/horizons/" rel="noopener">JPL Horizons</a>`; }
  const fetched = new Date(window.HALLEY.retrieved).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  source(`Comet positions come from NASA's Jet Propulsion Laboratory, orbit solution ${window.HALLEY.solution}, downloaded on ${fetched}. The nucleus surface is an artist's impression on the measured size, and brightness is JPL's estimate.`);
  async function askNasa() { // only when halley_live.py is serving this page
    try {
      const reply = await fetch('api/live'); if (!reply.ok) return;
      const d = await reply.json(), off = E.len(E.sub(E.halley(d.state[0]).p, d.state.slice(1, 4))) * E.AU_KM; E.addState(d.state);
      source(`Live from NASA's Jet Propulsion Laboratory at ${new Date(d.retrieved).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}, orbit solution ${d.solution}. The saved table was ${num(off, 0)} km away from it. The nucleus surface is an artist's impression on the measured size, and brightness is JPL's estimate.`);
    } catch (e) { /* the saved table is still good */ }
  }
  if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) { askNasa(); setInterval(askNasa, 600000); }

  // ================================================================ run
  function size() { const r = $('stage').getBoundingClientRect(); if (r.width && r.height && drawing) S.resize(r.width, r.height, dpr, { right: 0, bottom: 0, top: Math.min(r.height * .12, 60) }); }
  let last = 0, lastRead = 0;
  function frame(t) {
    requestAnimationFrame(frame);
    const dt = Math.min((t - last) / 1000 || 0, .1), real = (t - last) / 1000 || 0; last = t; clock += dt; step1(real, dt, t);
  }
  function step1(real, dt, t) {
    if (state.live) state.jd = nowJd(); else if (state.playing && !drag) state.jd += state.rate * Math.min(real, .25);
    if (state.jd >= LAST) { state.jd = LAST; playing(false); }
    if (fadeTo) { state.fade += (fadeTo.v > state.fade ? 1 : -1) * dt * 4; if (Math.abs(state.fade - fadeTo.v) < .12) { state.fade = fadeTo.v; const f = fadeTo; fadeTo = null; if (f.then) f.then(); } }
    if (t - lastRead > 160) { lastRead = t; readouts(); }
    tick();
    if (drawing) labels(S.render({ jd: state.jd, place: state.place, guides: $('guides').checked, constellations: $('constellations').checked, book: state.book, clock, fade: state.fade }, dt));
    if (real > .045 && document.hasFocus()) { if (++slow > 40 && dpr > .8) { dpr *= .8; slow = 0; size(); } } else slow = Math.max(0, slow - 2); // keep it smooth on slower machines
  }
  function start(kept) {
    try { S.init(canvas); drawing = true; $('wait').remove(); } catch (e) { $('wait').textContent = 'This browser cannot draw the 3D view, but the numbers still work.'; }
    if (kept && kept.jd && !kept.live) { state.jd = kept.jd; state.live = false; }
    if (drawing) { size(); view(kept && kept.mode || 'comet', true); new ResizeObserver(size).observe($('stage')); }
    readouts(); requestAnimationFrame(frame);
  }
  window.HALLEY_APP = { state, step1, size, jump, visit, view, readouts }; // for tests
  const hot = window.claude && window.claude.hot;
  if (hot && hot.snapshot) hot.snapshot(() => ({ jd: state.jd, live: state.live, mode: S.view.mode }));
  if (hot && hot.ready) hot.ready(start); else start(hot && hot.data);
})();
