#!/usr/bin/env python3
# Writes the sheep icon to stdout:
#   python3 tools/sheep-icon.py > herdr-indicator@tekiomo.github.io/icons/herdr-indicator-symbolic.svg
#   python3 tools/sheep-icon.py --badge > herdr-indicator@tekiomo.github.io/icons/herdr-indicator-badge-symbolic.svg
#
# A sheep seen from behind: a fluffy round body with a little tail hanging
# down, two short legs and the ears peeking out on both sides. Symbolic icons
# are recolored by fill, so the tail is set off by a cut-out (even-odd fill)
# rather than by a second color.
# Arguments (all optional): bumps, tail top, ears (0/1), leg offset,
# tail length, tail half width, tail end radius.
import math, sys

BADGE = '--badge' in sys.argv
args = [a for a in sys.argv[1:] if a != '--badge']
arg = lambda i, d: float(args[i]) if len(args) > i else d
bumps = int(arg(0, 9))
tail_y = arg(1, 5.2)
ears = arg(2, 1)
leg_gap = arg(3, 2.6)      # distance of each leg from the middle
CX, CY, R, B = 8.0, 7.6, 5.3, 0.75   # body centre, radius, bump size
def scallop():
    pts = []
    for i in range(360):
        t = 2 * math.pi * i / 360
        r = R + B * abs(math.cos(bumps * t / 2)) ** 0.6
        pts.append((CX + r * math.cos(t), CY + r * math.sin(t)))
    return pts
def circle(cx, cy, r, ccw=False, n=48):
    pts = [(cx + r * math.cos(2 * math.pi * i / n), cy + r * math.sin(2 * math.pi * i / n)) for i in range(n)]
    return pts[::-1] if ccw else pts
def ellipse(cx, cy, rx, ry, ang, n=40):
    a = math.radians(ang)
    return [(cx + rx * math.cos(t) * math.cos(a) - ry * math.sin(t) * math.sin(a),
             cy + rx * math.cos(t) * math.sin(a) + ry * math.sin(t) * math.cos(a))
            for t in [2 * math.pi * i / n for i in range(n)]]
def rrect(x0, y0, x1, y1, r, n=8):
    pts = []
    for (cx, cy, a0) in [(x1 - r, y1 - r, 0), (x0 + r, y1 - r, 90), (x0 + r, y0 + r, 180), (x1 - r, y0 + r, 270)]:
        for k in range(n + 1):
            a = math.radians(a0 + 90 * k / n)
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts
P = lambda pts: 'M' + ' L'.join(f'{x:.2f},{y:.2f}' for x, y in pts) + ' Z'
tail_len = arg(4, 3.6)     # from where it hangs to its rounded end
tail_w = arg(5, 0.7)       # half width at the top
tail_rb = arg(6, 1.3)     # radius of the rounded end
ring = 0.6
def drop(top, w, rb, length, ccw=False, n=40):
    # a hanging tail: narrow at the top, a round end at the bottom
    by = top + length - rb
    pts = [(CX - w, top), (CX + w, top)]
    for k in range(n + 1):
        a = math.radians(0 - 0 + 180 * k / n)
        pts.append((CX + rb * math.cos(a), by + rb * math.sin(a)))
    return pts[::-1] if ccw else pts
paths = []
# the cut-out goes round the sides and the end; the tail itself starts a
# little higher so its top stays joined to the body
hole = drop(tail_y, tail_w + ring, tail_rb + ring, tail_len + ring, ccw=True)
paths.append(('evenodd', P(scallop()) + ' ' + P(hole)))
paths.append(('nonzero', P(drop(tail_y - 0.6, tail_w, tail_rb, tail_len + 0.6))))
for sx in (-1, 1):
    x = CX + sx * leg_gap
    paths.append(('nonzero', P(rrect(x - 0.95, 11.5, x + 0.95, 15.6, 0.8))))
    if ears:
        paths.append(('nonzero', P(ellipse(CX + sx * 6.2, 4.6, 1.5, 0.85, sx * 25))))
# With --badge, a round hole is cut at the lower right corner, where the
# extension draws its dot (like the unread mark on Slack's icon). The hole is
# wider than the dot, leaving a ring of background between them.
BADGE_C, BADGE_R = 16 - 3.55, 4.6
print('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16">')
if BADGE:
    print('  <clipPath id="badge">')
    print(f'    <path clip-rule="evenodd" d="M-1,-1 H17 V17 H-1 Z {P(circle(BADGE_C, BADGE_C, BADGE_R, n=64))}"/>')
    print('  </clipPath>')
    print('  <g clip-path="url(#badge)">')
for rule, d in paths:
    extra = ' fill-rule="evenodd"' if rule == 'evenodd' else ''
    print(f'  <path fill="#2e3436"{extra} d="{d}"/>')
if BADGE:
    print('  </g>')
print('</svg>')
