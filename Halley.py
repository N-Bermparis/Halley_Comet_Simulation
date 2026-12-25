"""The orbit of comet Halley, after the BASIC program for the Amstrad computers (Halley.BAS).

    python Halley.py            run the animation in the terminal
    python Halley.py --table    print the 13 positions instead

The variables keep the names they have in the BASIC listing. Line numbers in the comments
point to it.
"""

import math
import sys
import time

K = 6.28           # line 70: 2 pi, so that times are in years and distances in au
PHD = 0.59         # perihelion distance of the comet, in au
PH = 1986.10833    # date of perihelion, 9 February 1986
SD = 1985.525      # line 80: starting date
TI = 0.0833        # time between two positions, one month
N = 13             # number of positions


def positions():
    """Return (date, distance from the Sun in au, screen column, screen row) for every month."""
    result = []
    a1 = None
    for i in range(1, N + 1):
        date = SD + (i - 1) * TI
        a6 = K * (date - PH) / math.sqrt(2 * PHD ** 3)  # 100
        if a1 is None:
            a1 = a6                                     # 110: first guess
        while True:                                     # 120 to 180: Newton's method for x^3 + 3x = 3 A6
            a2 = a1 - (a1 ** 3 + 3 * a1 - 3 * a6) / (3 * a1 ** 2 + 3)
            error = abs(a2 ** 3 + 3 * a2 - 3 * a6)
            a1 = a2
            if error < 0.0001:                          # 160
                break
        a7 = math.atan(a2)                              # 190: half of the angle from perihelion
        a8 = PHD * (1 + math.tan(a7) ** 2)              # 220: distance from the Sun
        x = 40 - PHD + 4 * a8 * math.cos(2 * a7)        # 230
        y = 10 + 4 * a8 * math.sin(2 * a7)              # 240
        result.append((date, a8, x, y))
    return result


def frame(i, x, y):
    """One picture: the Sun (*), Earth (o) and the comet, whose tail points away from the Sun."""
    screen = [[" "] * 80 for _ in range(25)]

    def put(column, row, character):
        if 1 <= column <= 80 and 1 <= row <= 25:
            screen[row - 1][column - 1] = character

    put(40, 10, "*")                                            # 260
    column, row = math.floor(x + 0.5), math.floor(y + 1.5)      # 280
    put(column, row, "!" if row < 10 else "\u00a1")             # SYMBOL 255 was an upside-down "!"
    angle = (i - 2) * math.pi / 6                               # 290
    put(round(40 + 4 * math.cos(angle)), round(10 - 4 * math.sin(angle)), "o")
    return "\n".join("".join(line).rstrip() for line in screen)


def main():
    orbit = positions()
    if "--table" in sys.argv[1:]:
        print("step      date   distance (au)")
        for i, (date, distance, _, _) in enumerate(orbit, 1):
            print(f"{i:4d}  {date:8.3f}   {distance:8.3f}")
        return
    try:
        while True:                                             # 360: GOTO 260
            for i, (date, distance, x, y) in enumerate(orbit, 1):
                print("\033[2J\033[H" + frame(i, x, y))
                print(f"{date:8.3f}   {distance:.3f} au from the Sun   (Ctrl+C to stop)")
                time.sleep(0.5)                                 # 310
    except KeyboardInterrupt:
        print()


if __name__ == "__main__":
    main()
