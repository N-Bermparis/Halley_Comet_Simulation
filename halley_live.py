#!/usr/bin/env python3
"""Halley's Comet, live, from NASA.

    python halley_live.py                 open the 3D view with live NASA/JPL data
    python halley_live.py --now           print where the comet is right now
    python halley_live.py --refresh       download the whole orbit table again
    python halley_live.py --offline       open the 3D view with the saved table only

Needs Python 3.8 or newer and nothing else. The data comes from JPL Horizons,
the service NASA uses for its own ephemerides: https://ssd.jpl.nasa.gov/horizons/
"""

import argparse
import datetime as dt
import functools
import http.server
import json
import math
import pathlib
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser

API = "https://ssd.jpl.nasa.gov/api/horizons.api"
COMET = "DES=1P;CAP;"  # comet 1P, the orbit solution for the current apparition
WEB = pathlib.Path(__file__).resolve().parent / "web"
TABLE = WEB / "data" / "halley.js"

# One state a year is enough far from the Sun. Around each perihelion the comet
# moves fast, so there the table has one state every 40 days.
WINDOWS = [
    ("1984-01-01", "2064-01-02", "1y"),
    ("1985-05-01", "1987-02-01", "40d"),
    ("2060-10-15", "2062-06-30", "40d"),
]


# ------------------------------------------------------------ NASA/JPL Horizons


def horizons_url(**params):
    query = {"format": "text", "COMMAND": COMET, "OBJ_DATA": "NO", "CSV_FORMAT": "YES"}
    query.update(params)
    quoted = {k: v if k == "format" else f"'{v}'" for k, v in query.items()}
    return API + "?" + urllib.parse.urlencode(quoted, quote_via=urllib.parse.quote)


def ask_horizons(**params):
    """Return (header text, list of CSV rows) from one Horizons request."""
    request = urllib.request.Request(
        horizons_url(**params), headers={"User-Agent": "Halley_Comet_Simulation"}
    )
    with urllib.request.urlopen(request, timeout=30) as reply:
        return read_table(reply.read().decode("utf-8", "replace"))


def read_table(text):
    if "$$SOE" not in text or "$$EOE" not in text:
        raise ValueError("Horizons sent no table:\n" + text.strip()[:600])
    header, rest = text.split("$$SOE", 1)
    body = rest.split("$$EOE", 1)[0]
    rows = [[c.strip() for c in line.split(",")] for line in body.splitlines() if line.strip()]
    return header, rows


def vectors(**when):
    """Heliocentric position (au) and velocity (au/day), ecliptic of J2000."""
    header, rows = ask_horizons(
        EPHEM_TYPE="VECTORS", CENTER="@10", REF_PLANE="ECLIPTIC", OUT_UNITS="AU-D", VEC_TABLE="2", **when
    )
    # columns: Julian date (TDB), calendar date, x, y, z, vx, vy, vz
    return header, [[float(row[0])] + [float(v) for v in row[2:8]] for row in rows]


def julian_date(moment=None):
    moment = moment or dt.datetime.now(dt.timezone.utc)
    return moment.timestamp() / 86400 + 2440587.5


def state_now():
    """The comet's state this minute, asked from JPL."""
    jd_tdb = julian_date() + 69.184 / 86400  # UTC to TDB, 37 leap seconds + 32.184 s
    header, rows = vectors(TLIST=f"{jd_tdb:.6f}")
    return {"state": rows[0], "solution": solution_name(header), "retrieved": utc_stamp()}


def solution_name(header):
    found = re.search(r"Target body name:.*?\{source:\s*([^}]+)\}", header)
    return found.group(1).strip() if found else "unknown"


def utc_stamp():
    return dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


# ------------------------------------------------------------ the orbit table


def write_table(states, solution, retrieved, path=TABLE):
    states = sorted({round(s[0], 6): s for s in states}.values())
    lines = ",\n".join("[" + ",".join(f"{v:.12g}" for v in s) + "]" for s in states)
    meta = {
        "source": "NASA/JPL Horizons",
        "solution": solution,
        "retrieved": retrieved,
        "columns": "JD(TDB), x, y, z [au], vx, vy, vz [au/day], heliocentric, ecliptic J2000",
    }
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        "// Written by halley_live.py from NASA/JPL Horizons. Do not edit by hand.\n"
        "window.HALLEY = Object.assign(" + json.dumps(meta) + ", {states: [\n" + lines + "\n]});\n",
        encoding="utf-8",
    )
    return len(states)


def refresh_table():
    states, header = [], ""
    for start, stop, step in WINDOWS:
        header, rows = vectors(START_TIME=start, STOP_TIME=stop, STEP_SIZE=step)
        states += rows
        time.sleep(0.5)  # JPL asks for one request at a time
    count = write_table(states, solution_name(header), utc_stamp())
    print(f"Saved {count} states from JPL Horizons to {TABLE.relative_to(WEB.parent)}")


# ------------------------------------------------------------ text report


def print_now(lat, lon):
    now = dt.datetime.now(dt.timezone.utc)
    header, rows = ask_horizons(
        EPHEM_TYPE="OBSERVER",
        CENTER="coord@399",
        COORD_TYPE="GEODETIC",
        SITE_COORD=f"{lon},{lat},0",
        START_TIME=now.strftime("%Y-%m-%d %H:%M"),
        STOP_TIME=(now + dt.timedelta(minutes=1)).strftime("%Y-%m-%d %H:%M"),
        STEP_SIZE="1m",
        QUANTITIES="1,4,9,19,20,29",
        ANG_FORMAT="DEG",
    )
    # date, sun flag, moon flag, RA, Dec, azimuth, altitude, T-mag, N-mag, r, rdot, delta, deldot, constellation
    row = rows[0]
    ra, dec, az, alt = map(float, row[3:7])
    nuclear, r, rdot, delta = row[8], *map(float, row[9:12])
    compass = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][round(az / 45) % 8]
    _, now_rows = vectors(TLIST=f"{julian_date() + 69.184 / 86400:.6f}")
    speed = math.dist(now_rows[0][4:7], (0, 0, 0)) * 149597870.7 / 86400
    print(f"1P/Halley  {row[0]} UTC   (JPL Horizons, solution {solution_name(header)})")
    print(f"  From the Sun     {r:9.4f} au   {'closing in' if rdot < 0 else 'moving away'} at {abs(rdot):.2f} km/s")
    print(f"  From Earth       {delta:9.4f} au   its light takes {delta * 499.005 / 3600:.2f} hours to get here")
    print(f"  Speed            {speed:9.3f} km/s around the Sun")
    print(f"  In the sky       RA {ra / 15:.3f} h, Dec {dec:+.2f} deg, constellation {row[13]}")
    print(f"  From {lat:.2f}, {lon:.2f}  {az:.1f} deg ({compass}), {alt:.1f} deg {'above' if alt > 0 else 'below'} the horizon")
    print(f"  Nucleus          magnitude {nuclear}")


# ------------------------------------------------------------ local web server


class Handler(http.server.SimpleHTTPRequestHandler):
    offline = False
    _cache = (0.0, None)
    _lock = threading.Lock()

    def do_GET(self):
        if self.path.split("?")[0] == "/api/live":
            return self.send_live()
        return super().do_GET()

    def send_live(self):
        cls = type(self)
        status, body = 200, None
        if cls.offline:
            status, body = 503, {"error": "started with --offline"}
        else:
            with cls._lock:  # at most one request to JPL every five minutes
                when, body = cls._cache
                if body is None or time.time() - when > 300:
                    try:
                        body = state_now()
                        cls._cache = (time.time(), body)
                    except (OSError, ValueError) as problem:
                        status, body = 502, {"error": str(problem)}
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def log_message(self, *args):
        pass


def serve(port, offline, open_browser):
    Handler.offline = offline
    handler = functools.partial(Handler, directory=str(WEB))
    with http.server.ThreadingHTTPServer(("127.0.0.1", port), handler) as server:
        address = f"http://127.0.0.1:{server.server_address[1]}/"
        print(f"Halley is at {address}   (Ctrl+C to stop)")
        if open_browser:
            threading.Timer(0.5, webbrowser.open, [address]).start()
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            print("\nStopped.")


def main():
    parser = argparse.ArgumentParser(description="Halley's Comet, live, from NASA/JPL Horizons.")
    parser.add_argument("--now", action="store_true", help="print the comet's position and leave")
    parser.add_argument("--refresh", action="store_true", help="download the orbit table again first")
    parser.add_argument("--offline", action="store_true", help="never contact JPL")
    parser.add_argument("--lat", type=float, default=37.98, help="latitude in degrees, north positive (default Athens)")
    parser.add_argument("--lon", type=float, default=23.73, help="longitude in degrees, east positive (default Athens)")
    parser.add_argument("--port", type=int, default=8061)
    parser.add_argument("--no-browser", action="store_true", help="start the server without opening a browser")
    options = parser.parse_args()

    try:
        if options.now:
            return print_now(options.lat, options.lon)
        if options.refresh or not TABLE.exists():
            refresh_table()
    except (OSError, ValueError) as problem:
        print(f"Could not reach JPL Horizons: {problem}")
        if options.now or not TABLE.exists():
            raise SystemExit(1)
        print("Carrying on with the saved table.")
    serve(options.port, options.offline, not options.no_browser)


if __name__ == "__main__":
    main()
