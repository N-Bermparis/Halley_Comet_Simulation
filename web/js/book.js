/* "The orbit of comet Halley, a model for the Amstrad computers": the BASIC listing in Halley.BAS,
 * line by line, on a copy of the machine's 80 by 25 text screen. */
(function () {
  'use strict';
  const E = window.EPH, N = 13;
  const K = 6.28, PHD = .59, PH = 1986.10833, SD = 1985.525, TI = .0833; // lines 70 and 80

  // Lines 90 to 250. A(1..8) keep the names they have in the listing.
  const months = [];
  for (let I = 1; I <= N; I++) {
    const A6 = K * (SD + (I - 1) * TI - PH) / Math.sqrt(2 * PHD ** 3); // 100
    let A1 = I === 1 ? A6 : months[I - 2].A2, A2, A3, A4;               // 110: start from the first guess or the last answer
    do {
      const A5 = -(A1 ** 3 + 3 * A1 - 3 * A6) / (3 * A1 ** 2 + 3);      // 120: one step of Newton's method
      A2 = A1 + A5; A3 = A2 ** 3 + 3 * A2 - 3 * A6; A4 = Math.abs(A3);  // 130 to 150
      A1 = A2;                                                          // 170
    } while (A4 >= .0001);                                              // 160, 180
    const A7 = Math.atan(A2), A8 = PHD * (1 + Math.tan(A7) ** 2);       // 190, 220
    months.push({ A2, r: A8, X: 40 - PHD + 4 * A8 * Math.cos(2 * A7), Y: 10 + 4 * A8 * Math.sin(2 * A7), year: SD + (I - 1) * TI }); // 230, 240
  }
  const jdOf = year => { const y = Math.floor(year), a = Date.UTC(y, 0, 1), b = Date.UTC(y + 1, 0, 1); return E.jdFromDate(a + (year - y) * (b - a)); };

  const GLYPH = { // 8 by 8 characters, one byte a row
    '*': [0, 102, 60, 255, 60, 102, 0, 0], '!': [24, 24, 24, 24, 24, 0, 24, 0], o: [0, 0, 60, 102, 102, 102, 60, 0],
    tail: [24, 0, 24, 24, 24, 24, 24, 24], // line 60: SYMBOL 255,24,0,24,24,24,24,24,24
  };
  let ctx;
  const print = (glyph, col, row) => {
    if (col < 1 || col > 80 || row < 1 || row > 25) return;
    GLYPH[glyph].forEach((bits, j) => { for (let i = 0; i < 8; i++) if (bits >> (7 - i) & 1) ctx.fillRect((col - 1) * 8 + i, ((row - 1) * 8 + j) * 2, 1, 2); });
  };
  function screen(canvas, i) { // lines 260 to 340, for month i (counted from 0)
    ctx = canvas.getContext('2d'); ctx.fillStyle = '#00007f'; ctx.fillRect(0, 0, 640, 400); ctx.fillStyle = '#ffff00';
    const m = months[i], I = i + 1, XX1 = Math.floor(m.X + .5), YY1 = Math.floor(m.Y + 1.5);
    print('*', 40, 10);
    print(YY1 < 10 ? '!' : 'tail', XX1, YY1);
    print('o', Math.round(40 + 4 * Math.cos((I - 2) * Math.PI / 6)), Math.round(10 - 4 * Math.sin((I - 2) * Math.PI / 6)));
  }

  // The book's parabola, turned to lie in the real plane of the orbit so both can be compared.
  function parabola() {
    const peri = E.halley(E.perihelionNear(2446470)), P = E.unit(peri.p), Q = E.unit(peri.v);
    return Array.from({ length: 241 }, (_, k) => { const s = (k - 120) / 120 * 2.65, r = PHD * (1 + s * s), v = 2 * Math.atan(s); return [0, 1, 2].map(i => r * (Math.cos(v) * P[i] + Math.sin(v) * Q[i])); });
  }
  window.BOOK = { months, screen, parabola, jdOf };
})();
