"""Example: a command console and chair. Run from the project folder with:
blender --background --python docs/reference/blender/example_console.py
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from haven_export import box, cylinder, export, material, reset  # noqa: E402

reset()
steel = material('steel', 0x5D6F88)
dark = material('dark', 0x27313F)
trim = material('trim', 0x93A5BA)
seat = material('seat', 0xA8552F)
screen = material('screen', 0x59D2FF, glow=True)
amber = material('amber', 0xFFB347, glow=True)

# Desk: a plinth, a body, a sloping control panel
box(dark, 0, 0, 0, 92, 24, 4)
box(steel, 0, 2, 4, 86, 20, 20)
box(trim, 0, -1, 24, 94, 28, 3)
for x in (-29, 0, 29):
    box(dark, x, -8.6, 7, 24, 2, 14)                  # recessed front panels
    box(amber, x, -10, 18, 10, 0.8, 1.4, bevel=0)      # small lamps
    box(dark, x, 6, 27, 26, 4, 19, tilt=12)            # monitors
    box(screen, x, 3.6, 29.2, 22, 0.8, 14.5, bevel=0, tilt=12)
for x in range(-38, 39, 7):
    box(amber if x % 3 == 0 else trim, x, -10, 27, 3.4, 3, 1, bevel=0.2)  # switches

# Chair in front of the desk
cylinder(dark, 58, -22, 0, 9, 2.5)
cylinder(trim, 58, -22, 2.5, 2.2, 10)
box(seat, 58, -22, 12, 19, 18, 4.5, bevel=1.6)
box(seat, 58, -13, 16, 18, 4.5, 24, bevel=1.6, tilt=8)
for x in (48.5, 67.5):
    box(dark, x, -22, 20, 2.6, 14, 2.6)

# Two pressure tanks
for x in (-66, -84):
    cylinder(dark, x, 2, 0, 8.6, 4)
    cylinder(steel, x, 2, 4, 7.6, 44, bevel=3)
    cylinder(trim, x, 2, 16, 8.2, 3)
    cylinder(trim, x, 2, 36, 8.2, 3)
    box(screen, x, -6, 24, 3, 1, 8, bevel=0)

export(os.path.join(HERE, 'example_console.json'))
