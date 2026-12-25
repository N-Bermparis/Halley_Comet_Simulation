# Halley Comet Simulation

Halley's Comet in real time and in 3D, placed by NASA data. The project began with a BASIC program for the Amstrad, from a book my grandfather had.

**[Open it in your browser](https://n-bermparis.github.io/Halley_Comet_Simulation/)**, with nothing to install.

<img src="img/live-1986.jpg" alt="The comet in March 1986 with its white dust tail and blue gas tail">

## Run it

```
python halley_live.py
```

It needs Python 3.8 or newer and nothing else. It opens the 3D view in your browser and asks [NASA/JPL Horizons](https://ssd.jpl.nasa.gov/horizons/) where the comet is right now.

| Command | What it does |
| --- | --- |
| `python halley_live.py` | Opens the live 3D view |
| `python halley_live.py --now` | Prints distance, speed and direction, straight from JPL |
| `python halley_live.py --now --lat 38.25 --lon 21.73` | The same, for your own place |
| `python halley_live.py --refresh` | Downloads the whole orbit table again, then opens the view |
| `python halley_live.py --offline` | Opens the view with the saved table only |
| `python Halley.py` | Runs the program from the book in the terminal |

`web/index.html` also works on its own, without Python, using the saved NASA table. On GitHub Pages or any other static host, publish the `web` folder.

## What you see

| | |
| --- | --- |
| <img src="img/live-now.jpg" alt="The bare nucleus today"> | <img src="img/live-orbit.jpg" alt="The whole orbit with the planets"> |
| **Beside it.** Today Halley is a bare, frozen nucleus 35 au from the Sun. Jump to 1986 or 2061 and the tails appear. | **Whole orbit.** The path, the planets and the direction of travel. Click a name to fly there. |
| <img src="img/live-sky.jpg" alt="The comet above the horizon in Athens in March 1986"> | <img src="img/live-book.jpg" alt="The BASIC program running on an Amstrad screen"> |
| **From Earth.** Which way to face, how high to look and the best time tonight, from any place. | **The book.** The original listing, running next to NASA's numbers. |

Drag to turn, scroll or pinch to zoom. One zoom goes from the 15 km nucleus to the edge of the planets.

## How it works

| File | Contents |
| --- | --- |
| `halley_live.py` | Asks JPL Horizons, saves the orbit table, serves the page on your computer |
| `web/data/halley.js` | The saved table: 115 JPL positions and velocities from 1984 to 2064 |
| `web/js/ephemeris.js` | Positions, sky directions, brightness |
| `web/js/scene.js` | The 3D picture (three.js) |
| `web/js/book.js` | The BASIC program, line by line |
| `web/js/app.js`, `web/index.html` | Controls and readouts |

**Position.** Between two JPL states the comet follows a Kepler orbit from each side, and the two answers are blended. Against a separate integration with the planets' gravity, the result stays within 0.00001 au inside 3 au of the Sun, and within 0.0012 au everywhere from 1984 to 2064. Planets use JPL's approximate elements.

**Direction.** Compared with JPL Horizons for Athens on six dates in 1986, 2026 and 2061, compass direction and height agree to about 0.01 degrees. Air bends light near the horizon by up to half a degree more, which is not included.

**Tails.** Dust grains leave the comet at every moment of the past 75 days and then follow their own orbits, pushed outwards by sunlight. The gas tail follows a solar wind of 400 km/s. Gas and dust output follow the water-ice law that JPL uses for Halley. Their shapes are computed; their brightness is set by eye.

**Nucleus.** The size is measured (about 15 by 8 by 8 km). The surface is an artist's impression.

## The program from the book

`Halley.BAS` treats the orbit as a parabola and solves it with Newton's method, for 13 dates a month apart from July 1985 to July 1986. It is good: perihelion falls within about two hours of JPL's time, and the distances are within 3%. It even flips the comet's symbol after perihelion so that the tail points away from the Sun.

`Halley.py` is the Python version. The first version lost the loop in lines 120 to 180, so Newton's method ran only once a month and some distances came out about five times too large. It now gives the book's numbers.

`Halley_simulation.py` is the earlier flat animation, kept for history:

<img src="img/hsp.png" alt="The earlier pygame simulation">

## The History of Halley's Comet

Until the time of English astronomer Edmond Halley (1656-1742), comets were believed to make only one pass through the solar system.

But in 1705, Halley used Isaac Newton's theories of gravitation and planetary motions to compute the orbits of several comets. Halley found the similarities in the orbits of bright comets reported in 1531, 1607, and 1682 and he suggested that the trio was actually a single comet making return trips. Halley correctly predicted the comet would return in 1758. History's first known "periodic" comet was later named in his honor.

The comet has since been connected to ancient observations going back more than 2,000 years. It is featured in the famous Bayeux tapestry, which chronicles the Battle of Hastings in 1066.

In 1986, an international fleet spacecraft met the comet for an unprecedented study from a variety of vantage points. The science fleet included Japan's Suisei and Sakigake spacecraft, the Soviet Union's Vega 1 and Vega 2 (repurposed after a successful Venus mission), the international ISEE-3 (ICE) spacecraft, and the European Space Agency's Giotto. NASA's Pioneer 7 and Pioneer 12 also contributed to the bounty of science data collected.

<img src="img/Halley.jpg" title="Halley" alt="Photograph of Halley's Comet in 1986">

## Credits

Comet positions: NASA/JPL Horizons. Stars, constellations and Milky Way: d3-celestial. 3D library and Earth image: three.js. Typeface: Jost. Licenses are in `THIRD_PARTY.txt`.
