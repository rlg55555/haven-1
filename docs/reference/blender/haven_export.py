"""Blender helper for Haven-1: build equipment from simple parts and export it for the game.

The game's engine (Phaser World3D) cannot open Blender files, but World3D.createGeometry() accepts plain
lists of points and colors. This script writes those lists to a small .json file.

Measurements: 1 Blender unit = 1 game unit. A room is 240 wide, 135 high and 120 deep.
Blender axes: x = right, z = up, and the side facing the player is NEGATIVE y. Stand every model on z = 0.
"""
import json
import math

import bpy  # must come before bmesh when run outside Blender
import bmesh
from mathutils import Vector
from mathutils.bvhtree import BVHTree

MATERIALS = {}


def reset():
    """Start with an empty scene."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    MATERIALS.clear()


def material(name, color, glow=False):
    """color is 0xRRGGBB. glow=True is for screens and lamps: the game shows them at full brightness."""
    mat = bpy.data.materials.new(name)
    rgb = [((color >> s) & 255) / 255 for s in (16, 8, 0)]
    mat.diffuse_color = (*rgb, 1)
    MATERIALS[mat.name] = (rgb, glow)
    return mat


def finish(obj, mat, bevel=0.8):
    """Give a part its material and a small bevel. The bevel catches the light and stops it looking like a toy block."""
    obj.data.materials.append(mat)
    if bevel:
        mod = obj.modifiers.new('bevel', 'BEVEL')
        mod.width, mod.segments, mod.limit_method = bevel, 1, 'ANGLE'
    return obj


def box(mat, x, y, z, w, d, h, bevel=0.8, tilt=0):
    """A box. x, y is its middle and z is its bottom. tilt leans it back, in degrees."""
    bpy.ops.mesh.primitive_cube_add(size=1, location=(x, y, z + h / 2), rotation=(-math.radians(tilt), 0, 0))
    obj = bpy.context.object
    obj.scale = (w, d, h)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return finish(obj, mat, bevel)


def cylinder(mat, x, y, z, radius, h, sides=16, bevel=0.6):
    """An upright cylinder. x, y is its middle and z is its bottom."""
    bpy.ops.mesh.primitive_cylinder_add(vertices=sides, radius=radius, depth=h, location=(x, y, z + h / 2))
    return finish(bpy.context.object, mat, bevel)


def export(path, shade=0.55):
    """Write every mesh in the scene to one .json file, with soft contact shadows stored in the colors."""
    deps = bpy.context.evaluated_depsgraph_get()
    tris = []  # (corner points, normal, color, glow)
    points, faces = [], []
    for obj in bpy.context.scene.objects:
        if obj.type != 'MESH':
            continue
        bm = bmesh.new()
        bm.from_object(obj, deps)
        bm.transform(obj.matrix_world)
        bmesh.ops.triangulate(bm, faces=bm.faces)
        bm.normal_update()
        rgb, glow = MATERIALS[obj.data.materials[0].name]
        for f in bm.faces:
            corners = [v.co.copy() for v in f.verts]
            tris.append((corners, f.normal.copy(), rgb, glow))
            faces.append([len(points) + i for i in range(3)])
            points.extend(corners)
        bm.free()
    # The floor also blocks light, so models look planted instead of floating.
    n = len(points)
    points += [Vector(p) for p in ((-500, -500, 0), (500, -500, 0), (500, 500, 0), (-500, 500, 0))]
    faces += [[n, n + 1, n + 2], [n, n + 2, n + 3]]
    tree = BVHTree.FromPolygons(points, faces)
    rays = [Vector((math.cos(a) * r, math.sin(a) * r, math.sqrt(1 - r * r)))
            for r in (0.35, 0.75, 0.95) for a in [i * math.tau / 8 for i in range(8)]]

    def light(p, normal, middle):
        """1 = open, lower = tucked into a corner."""
        turn = Vector((0, 0, 1)).rotation_difference(normal)
        start = p.lerp(middle, 0.08) + normal * 0.15
        hits = sum(1 for r in rays if tree.ray_cast(start, turn @ r, 28)[0] is not None)
        return 1 - shade * hits / len(rays)

    out = {k: {'vertices': [], 'normals': [], 'colors': []} for k in ('lit', 'glow')}
    for corners, normal, rgb, glow in tris:
        part = out['glow' if glow else 'lit']
        middle = sum(corners, Vector()) / 3
        for p in corners:
            # Blender is z up, the game is y up with the player on positive z.
            part['vertices'] += [round(p.x, 2), round(p.z, 2), round(-p.y, 2)]
            part['normals'] += [round(normal.x, 3), round(normal.z, 3), round(-normal.y, 3)]
            k = 1 if glow else light(p, normal, middle)
            r, g, b = (min(255, int(c * k * 255)) for c in rgb)
            part['colors'].append(r << 16 | g << 8 | b)
    with open(path, 'w') as f:
        json.dump(out, f, separators=(',', ':'))
    print(f'{path}: {len(tris)} triangles')
