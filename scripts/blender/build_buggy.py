"""
Hero-Asset Off-Road Expedition Buggy Generator for Horizonte Selvagem.
Headless Blender 4.0 Python script.

Run via:
  blender --background --python scripts/blender/build_buggy.py

Exports:
  public/assets/models/blender/expedition_buggy.glb

Coordinate mapping (glTF export_yup=True):
  Blender +X = right   -> Three.js +X
  Blender +Y = forward -> Three.js -Z
  Blender +Z = up      -> Three.js +Y
"""

import math
import os
import bpy
import bmesh
from mathutils import Vector, Matrix, Euler

OUT_DIR = os.path.abspath("public/assets/models/blender")
OUT_PATH = os.path.join(OUT_DIR, "expedition_buggy.glb")
os.makedirs(OUT_DIR, exist_ok=True)


# ---------------------------------------------------------------------------
# Scene & Material Helpers
# ---------------------------------------------------------------------------

def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_pbr_material(
    name,
    base_color,
    metallic=0.0,
    roughness=0.5,
    coat=0.0,
    emission=None,
    emission_strength=0.0,
    alpha=1.0,
):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*base_color, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if emission is not None and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    if alpha < 1.0:
        bsdf.inputs["Alpha"].default_value = alpha
        mat.blend_method = "BLEND"
    return mat


def create_materials():
    """Build all PBR materials, preserving required Three.js material names."""
    return {
        # Required preserved names
        "body": make_pbr_material(
            "Mat_BodyPaint", (0.74, 0.28, 0.10), metallic=0.38, roughness=0.34, coat=0.78
        ),
        "chrome": make_pbr_material(
            "Mat_Chrome", (0.88, 0.91, 0.94), metallic=0.97, roughness=0.12
        ),
        "rust": make_pbr_material(
            "Mat_RustSteel", (0.29, 0.16, 0.10), metallic=0.68, roughness=0.82
        ),
        "flag": make_pbr_material(
            "Mat_FlagSSS", (0.88, 0.13, 0.10), metallic=0.0, roughness=0.76
        ),
        "lamp": make_pbr_material(
            "Mat_Headlight",
            (1.0, 0.93, 0.74),
            roughness=0.15,
            emission=(1.0, 0.89, 0.58),
            emission_strength=3.2,
        ),
        "brake": make_pbr_material(
            "Mat_BrakeLight",
            (0.68, 0.05, 0.03),
            roughness=0.24,
            emission=(1.0, 0.11, 0.05),
            emission_strength=2.4,
        ),
        "glass": make_pbr_material(
            "Mat_Windshield",
            (0.48, 0.76, 0.75),
            metallic=0.12,
            roughness=0.07,
            coat=0.92,
            alpha=0.54,
        ),
        # Supporting high-contrast PBR materials
        "accent": make_pbr_material(
            "Mat_TealAccent", (0.11, 0.37, 0.37), metallic=0.42, roughness=0.38, coat=0.58
        ),
        "dark": make_pbr_material(
            "Mat_DarkSteel", (0.08, 0.10, 0.10), metallic=0.58, roughness=0.55
        ),
        "gunmetal": make_pbr_material(
            "Mat_Gunmetal", (0.22, 0.25, 0.27), metallic=0.84, roughness=0.32
        ),
        "spring": make_pbr_material(
            "Mat_SpringCoil", (0.86, 0.56, 0.08), metallic=0.72, roughness=0.28
        ),
        "caliper": make_pbr_material(
            "Mat_CaliperRed", (0.76, 0.09, 0.07), metallic=0.45, roughness=0.34, coat=0.60
        ),
        "tire": make_pbr_material(
            "Mat_TireRubber", (0.045, 0.048, 0.050), metallic=0.0, roughness=0.93
        ),
        "seat": make_pbr_material(
            "Mat_SeatLeather", (0.14, 0.10, 0.08), metallic=0.0, roughness=0.78
        ),
        "bolster": make_pbr_material(
            "Mat_SeatBolster", (0.08, 0.085, 0.09), metallic=0.0, roughness=0.86
        ),
        "cargo": make_pbr_material(
            "Mat_CargoCrate", (0.22, 0.29, 0.19), metallic=0.14, roughness=0.74
        ),
        "jerry": make_pbr_material(
            "Mat_JerryCan", (0.68, 0.10, 0.08), metallic=0.24, roughness=0.46
        ),
        "traction": make_pbr_material(
            "Mat_TractionBoard", (0.82, 0.52, 0.12), metallic=0.04, roughness=0.68
        ),
        "gauge": make_pbr_material(
            "Mat_GaugeFace",
            (0.10, 0.16, 0.18),
            roughness=0.22,
            emission=(0.18, 0.72, 0.68),
            emission_strength=1.1,
        ),
        "cable": make_pbr_material(
            "Mat_WinchCable", (0.36, 0.38, 0.40), metallic=0.88, roughness=0.42
        ),
    }


# ---------------------------------------------------------------------------
# BMesh Geometry Primitives & Builders
# ---------------------------------------------------------------------------

def finalize_mesh(name, bm, mat, smooth=True, auto_smooth_deg=38.0, bevel=0.0, bevel_segs=2):
    """Convert bmesh to Blender object with optional bevel and clean normals."""
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if bevel > 0.0 and len(bm.edges) > 0:
        sharp_edges = [
            e for e in bm.edges
            if len(e.link_faces) == 2 and e.calc_face_angle(0.0) > math.radians(28.0)
        ]
        if sharp_edges:
            bmesh.ops.bevel(
                bm,
                geom=sharp_edges,
                offset=bevel,
                offset_type="OFFSET",
                segments=bevel_segs,
                profile=0.5,
                affect="EDGES",
                clamp_overlap=True,
            )
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    mesh = bpy.data.meshes.new(f"{name}_Mesh")
    bm.to_mesh(mesh)
    bm.free()

    for poly in mesh.polygons:
        poly.use_smooth = smooth
    if smooth and hasattr(mesh, "use_auto_smooth"):
        mesh.use_auto_smooth = True
        mesh.auto_smooth_angle = math.radians(auto_smooth_deg)

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    if mat is not None:
        obj.data.materials.append(mat)
    return obj


def bm_add_box(bm, size, loc=(0, 0, 0), rot=(0, 0, 0)):
    sx, sy, sz = size
    mat_s = Matrix.Diagonal((sx, sy, sz, 1.0))
    mat_r = Euler(rot, "XYZ").to_matrix().to_4x4()
    mat_t = Matrix.Translation(loc)
    xform = mat_t @ mat_r @ mat_s
    bmesh.ops.create_cube(bm, size=1.0, matrix=xform)


def bm_add_cylinder(bm, radius1, radius2, depth, loc=(0, 0, 0), rot=(0, 0, 0), segments=16, cap=True):
    mat_r = Euler(rot, "XYZ").to_matrix().to_4x4()
    mat_t = Matrix.Translation(loc)
    xform = mat_t @ mat_r
    bmesh.ops.create_cone(
        bm,
        cap_ends=cap,
        cap_tris=False,
        segments=segments,
        radius1=radius1,
        radius2=radius2,
        depth=depth,
        matrix=xform,
    )


def bm_add_tube(bm, p1, p2, radius, segments=10, cap=True):
    v1 = Vector(p1)
    v2 = Vector(p2)
    diff = v2 - v1
    length = diff.length
    if length < 1e-5:
        return
    mid = (v1 + v2) * 0.5
    rot_q = diff.to_track_quat("Z", "Y")
    xform = Matrix.Translation(mid) @ rot_q.to_matrix().to_4x4()
    bmesh.ops.create_cone(
        bm,
        cap_ends=cap,
        cap_tris=False,
        segments=segments,
        radius1=radius,
        radius2=radius,
        depth=length,
        matrix=xform,
    )


def bm_add_polyline_tube(bm, points, radius, segments=10, closed=False, cap_ends=True):
    """Sweep a smooth connected tubular pipe along a 3D polyline."""
    pts = [Vector(p) for p in points]
    n = len(pts)
    if n < 2:
        return

    rings = []
    prev_up = None
    for i in range(n):
        if closed:
            t_prev = (pts[i] - pts[(i - 1) % n]).normalized()
            t_next = (pts[(i + 1) % n] - pts[i]).normalized()
            tangent = (t_prev + t_next)
            tangent = tangent.normalized() if tangent.length > 1e-5 else t_next
        elif i == 0:
            tangent = (pts[1] - pts[0]).normalized()
        elif i == n - 1:
            tangent = (pts[-1] - pts[-2]).normalized()
        else:
            t_prev = (pts[i] - pts[i - 1]).normalized()
            t_next = (pts[i + 1] - pts[i]).normalized()
            tangent = (t_prev + t_next)
            tangent = tangent.normalized() if tangent.length > 1e-5 else t_next

        if prev_up is None:
            ref = Vector((0, 0, 1)) if abs(tangent.z) < 0.9 else Vector((1, 0, 0))
            side = tangent.cross(ref).normalized()
            up = side.cross(tangent).normalized()
        else:
            side = tangent.cross(prev_up)
            if side.length < 1e-5:
                ref = Vector((0, 0, 1)) if abs(tangent.z) < 0.9 else Vector((1, 0, 0))
                side = tangent.cross(ref)
            side.normalize()
            up = side.cross(tangent).normalized()
        prev_up = up

        ring = []
        for s in range(segments):
            ang = (s / segments) * math.tau
            offset = (side * math.cos(ang) + up * math.sin(ang)) * radius
            ring.append(bm.verts.new(pts[i] + offset))
        rings.append(ring)

    ring_count = n if closed else n - 1
    for i in range(ring_count):
        r0 = rings[i]
        r1 = rings[(i + 1) % n]
        for s in range(segments):
            s_next = (s + 1) % segments
            bm.faces.new((r0[s], r0[s_next], r1[s_next], r1[s]))

    if not closed and cap_ends:
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])


def bm_add_helix(bm, p1, p2, coil_radius, wire_radius, turns=7.5, steps_per_turn=14, wire_segs=6):
    """Generate a true 3D helical coilover spring between p1 and p2."""
    v1 = Vector(p1)
    v2 = Vector(p2)
    axis = v2 - v1
    length = axis.length
    if length < 1e-5:
        return
    axis_dir = axis / length
    ref = Vector((1, 0, 0)) if abs(axis_dir.x) < 0.9 else Vector((0, 1, 0))
    u = axis_dir.cross(ref).normalized()
    v = axis_dir.cross(u).normalized()

    total_steps = int(turns * steps_per_turn)
    pts = []
    for i in range(total_steps + 1):
        t = i / total_steps
        ang = t * turns * math.tau
        # Slight end-coil flattening for realistic spring perch seating
        z_t = t
        center = v1 + axis * z_t
        pt = center + (u * math.cos(ang) + v * math.sin(ang)) * coil_radius
        pts.append(pt)

    bm_add_polyline_tube(bm, pts, wire_radius, segments=wire_segs, closed=False, cap_ends=True)


def bm_add_prism_loft(bm, profile_loops, close_ends=True):
    """Loft a closed solid through an ordered list of 2D/3D vertex loops of equal length."""
    rings = [[bm.verts.new(Vector(p)) for p in loop] for loop in profile_loops]
    n_pts = len(rings[0])
    for i in range(len(rings) - 1):
        r0 = rings[i]
        r1 = rings[i + 1]
        for j in range(n_pts):
            jn = (j + 1) % n_pts
            bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
    if close_ends:
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])


def bm_add_lathe_x(bm, profile_xr, segments=28, loc=(0, 0, 0), closed_profile=True):
    """Revolve a profile of (x, radius) pairs around the X axis."""
    lx, ly, lz = loc
    rings = []
    for px, rad in profile_xr:
        ring = []
        for s in range(segments):
            ang = (s / segments) * math.tau
            y = ly + math.cos(ang) * rad
            z = lz + math.sin(ang) * rad
            ring.append(bm.verts.new((lx + px, y, z)))
        rings.append(ring)

    count = len(rings) if closed_profile else len(rings) - 1
    for i in range(count):
        r0 = rings[i]
        r1 = rings[(i + 1) % len(rings)]
        for s in range(segments):
            sn = (s + 1) % segments
            bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))


def bm_add_hollow_pipe(bm, p1, p2, outer_r, inner_r, segments=16, flare=1.0):
    """Create a genuinely hollow tailpipe cylinder with wall thickness."""
    v1 = Vector(p1)
    v2 = Vector(p2)
    diff = v2 - v1
    length = diff.length
    rot_q = diff.to_track_quat("Z", "Y")
    xform = Matrix.Translation(v1) @ rot_q.to_matrix().to_4x4()

    r_out_0, r_out_1 = outer_r, outer_r * flare
    r_in_0, r_in_1 = inner_r, inner_r * flare

    ring_o0, ring_o1, ring_i0, ring_i1 = [], [], [], []
    for s in range(segments):
        ang = (s / segments) * math.tau
        ca, sa = math.cos(ang), math.sin(ang)
        ring_o0.append(bm.verts.new(xform @ Vector((ca * r_out_0, sa * r_out_0, 0.0))))
        ring_o1.append(bm.verts.new(xform @ Vector((ca * r_out_1, sa * r_out_1, length))))
        ring_i0.append(bm.verts.new(xform @ Vector((ca * r_in_0, sa * r_in_0, 0.0))))
        ring_i1.append(bm.verts.new(xform @ Vector((ca * r_in_1, sa * r_in_1, length))))

    for s in range(segments):
        sn = (s + 1) % segments
        # Outer wall
        bm.faces.new((ring_o0[s], ring_o0[sn], ring_o1[sn], ring_o1[s]))
        # Inner wall (reversed winding)
        bm.faces.new((ring_i0[sn], ring_i0[s], ring_i1[s], ring_i1[sn]))
        # Front lip
        bm.faces.new((ring_o1[s], ring_o1[sn], ring_i1[sn], ring_i1[s]))
        # Back lip
        bm.faces.new((ring_i0[s], ring_i0[sn], ring_o0[sn], ring_o0[s]))


class MaterialBucket:
    """Collects bmesh geometry per material key so each material exports as one clean mesh."""

    def __init__(self, mats):
        self.mats = mats
        self.bms = {}

    def get(self, key):
        if key not in self.bms:
            self.bms[key] = bmesh.new()
        return self.bms[key]

    def build_objects(self, prefix, parent, bevel_keys=None):
        bevel_keys = bevel_keys or {}
        objs = []
        for key, bm in self.bms.items():
            if len(bm.verts) == 0:
                bm.free()
                continue
            b_width = bevel_keys.get(key, 0.0)
            obj = finalize_mesh(
                f"{prefix}_{key}",
                bm,
                self.mats[key],
                smooth=True,
                auto_smooth_deg=38.0,
                bevel=b_width,
                bevel_segs=2,
            )
            obj.parent = parent
            objs.append(obj)
        return objs


# ---------------------------------------------------------------------------
# Component Builders
# ---------------------------------------------------------------------------

def build_chassis_and_body(bucket):
    """Sculpted multi-panel armored chassis, flared wheel arches, hood, grille, skid plates."""
    bm_body = bucket.get("body")
    bm_accent = bucket.get("accent")
    bm_rust = bucket.get("rust")
    bm_dark = bucket.get("dark")
    bm_chrome = bucket.get("chrome")
    bm_lamp = bucket.get("lamp")
    bm_brake = bucket.get("brake")

    # 1. Tubular Ladder Spaceframe Subframe (visible underneath & in wheel bays)
    for sx in (-1, 1):
        bm_add_polyline_tube(
            bm_dark,
            [
                (sx * 0.42, 1.94, 0.56),
                (sx * 0.42, 1.48, 0.44),
                (sx * 0.44, 0.85, 0.42),
                (sx * 0.44, -0.85, 0.42),
                (sx * 0.42, -1.48, 0.46),
                (sx * 0.40, -1.86, 0.58),
            ],
            0.042,
            segments=10,
        )
        # Upper frame side rails in front/rear suspension bays
        bm_add_polyline_tube(
            bm_dark,
            [
                (sx * 0.46, 1.88, 0.84),
                (sx * 0.52, 1.28, 0.96),
                (sx * 0.68, 0.72, 0.90),
            ],
            0.032,
            segments=8,
        )
        bm_add_polyline_tube(
            bm_dark,
            [
                (sx * 0.68, -0.88, 0.94),
                (sx * 0.54, -1.28, 0.98),
                (sx * 0.48, -1.80, 0.88),
            ],
            0.032,
            segments=8,
        )

    # Frame crossmembers
    for cy, cz, cw in [
        (1.86, 0.56, 0.88),
        (1.28, 0.44, 0.88),
        (0.55, 0.42, 0.92),
        (-0.55, 0.42, 0.92),
        (-1.28, 0.45, 0.88),
        (-1.80, 0.58, 0.84),
    ]:
        bm_add_tube(bm_dark, (-cw * 0.5, cy, cz), (cw * 0.5, cy, cz), 0.036, segments=8)

    # Front & Rear Differential Housings (anchors for CV half-shafts)
    for sy in (1, -1):
        bm_add_box(bm_rust, (0.44, 0.30, 0.26), (0, sy * 1.28, 0.44))
        bm_add_cylinder(
            bm_dark, 0.11, 0.11, 0.54, (0, sy * 1.28, 0.44), (0, math.radians(90), 0), segments=12
        )

    # 2. Ribbed Heavy-Duty Front & Underbody Skid Plate
    skid_sections = [
        # (y, half_width, z_bottom, z_top)
        (2.04, 0.46, 0.52, 0.57),
        (1.70, 0.50, 0.36, 0.41),
        (1.15, 0.54, 0.33, 0.38),
        (-1.15, 0.54, 0.33, 0.38),
        (-1.68, 0.48, 0.39, 0.44),
        (-1.90, 0.44, 0.50, 0.55),
    ]
    skid_loops = []
    for y, hw, zb, zt in skid_sections:
        skid_loops.append([
            (-hw, y, zb),
            (hw, y, zb),
            (hw * 0.94, y, zt),
            (-hw * 0.94, y, zt),
        ])
    bm_add_prism_loft(bm_rust, skid_loops, close_ends=True)

    # Stamped chrome reinforcement ribs along the front bash skid plate
    for rx in (-0.30, -0.10, 0.10, 0.30):
        bm_add_tube(bm_chrome, (rx, 2.02, 0.52), (rx, 1.66, 0.35), 0.018, segments=8)
        bm_add_tube(bm_chrome, (rx, 1.66, 0.35), (rx, 1.18, 0.32), 0.016, segments=8)

    # 3. Sculpted Multi-Panel Cabin Tub & Side Armor
    # Central floor pan & firewall
    bm_add_box(bm_dark, (1.46, 1.72, 0.10), (0, -0.08, 0.52))
    bm_add_box(bm_dark, (1.42, 0.12, 0.56), (0, 0.72, 0.78), (math.radians(12), 0, 0))
    bm_add_box(bm_dark, (1.42, 0.12, 0.58), (0, -0.90, 0.80), (math.radians(-10), 0, 0))

    # Sculpted Left & Right Side Body Panels (flared armored waist between wheels)
    for sx in (-1, 1):
        side_loops = []
        # Taper cleanly in front of and behind the cabin to leave wheel bays open
        profile_y = [
            (0.76, 0.64, 0.72, 0.56, 0.94),
            (0.45, 0.78, 0.88, 0.50, 0.92),
            (-0.45, 0.78, 0.88, 0.50, 0.92),
            (-0.88, 0.76, 0.86, 0.52, 0.96),
            (-1.28, 0.72, 0.80, 0.74, 1.04),
            (-1.82, 0.66, 0.74, 0.64, 1.00),
        ]
        for y, xi, xo, zb, zt in profile_y:
            # 4-point cross section per side (faceted armor bevel)
            if sx > 0:
                loop = [
                    (xi, y, zb),
                    (xo, y, zb + 0.08),
                    (xo, y, zt - 0.06),
                    (xi, y, zt),
                ]
            else:
                loop = [
                    (-xi, y, zt),
                    (-xo, y, zt - 0.06),
                    (-xo, y, zb + 0.08),
                    (-xi, y, zb),
                ]
            side_loops.append(loop)
        bm_add_prism_loft(bm_body, side_loops, close_ends=True)

        # Heavy Rock Sliders / Side Step Bars
        bm_add_box(bm_dark, (0.14, 1.56, 0.14), (sx * 0.88, -0.06, 0.50))
        bm_add_polyline_tube(
            bm_chrome,
            [
                (sx * 0.86, 0.66, 0.48),
                (sx * 0.98, 0.56, 0.46),
                (sx * 0.98, -0.68, 0.46),
                (sx * 0.86, -0.78, 0.48),
            ],
            0.032,
            segments=10,
        )

        # Recessed side armor accent stripe (Teal)
        bm_add_box(bm_accent, (0.04, 1.28, 0.12), (sx * 0.88, -0.10, 0.78))

    # 4. Sculpted Sloped Hood, Power Bulge & Louvered Scoop
    hood_sections = [
        # (y, top_hw, bot_hw, z_bot, z_top, crown)
        (0.68, 0.74, 0.76, 0.90, 1.08, 0.05),
        (1.18, 0.68, 0.72, 0.86, 1.02, 0.06),
        (1.62, 0.58, 0.64, 0.82, 0.95, 0.04),
        (1.90, 0.50, 0.56, 0.78, 0.88, 0.02),
    ]
    hood_loops = []
    for y, thw, bhw, zb, zt, crown in hood_sections:
        hood_loops.append([
            (-bhw, y, zb),
            (bhw, y, zb),
            (thw, y, zt),
            (thw * 0.35, y, zt + crown),
            (-thw * 0.35, y, zt + crown),
            (-thw, y, zt),
        ])
    bm_add_prism_loft(bm_body, hood_loops, close_ends=True)

    # Sculpted Hood Scoop with intake mouth and louvers
    bm_add_box(bm_accent, (0.52, 0.64, 0.13), (0, 1.26, 1.08), (math.radians(-11), 0, 0))
    bm_add_box(bm_dark, (0.44, 0.08, 0.08), (0, 1.56, 1.02), (math.radians(-11), 0, 0))
    for i in range(4):
        ly = 1.04 + i * 0.11
        lz = 1.15 - i * 0.022
        bm_add_box(bm_dark, (0.42, 0.04, 0.025), (0, ly, lz), (math.radians(18), 0, 0))
    # Chrome hood pins / latches
    for sx in (-0.42, 0.42):
        bm_add_cylinder(bm_chrome, 0.028, 0.028, 0.025, (sx, 1.72, 0.94), (math.radians(-14), 0, 0), segments=10)

    # 5. Front Nose Fascia & Slatted Radiator Grille
    # Grille surround frame
    bm_add_box(bm_dark, (1.16, 0.16, 0.42), (0, 1.88, 0.78))
    bm_add_box(bm_body, (1.22, 0.08, 0.07), (0, 1.93, 0.97))
    # Recessed radiator mesh backing
    bm_add_box(bm_rust, (0.86, 0.05, 0.30), (0, 1.93, 0.78))
    # 6 Horizontal Beveled Radiator Grille Slats + center vertical bar
    for i in range(6):
        sz = 0.66 + i * 0.048
        bm_add_box(bm_chrome, (0.86, 0.045, 0.018), (0, 1.965, sz))
    bm_add_box(bm_dark, (0.045, 0.06, 0.32), (0, 1.96, 0.78))

    # Dual Rally Headlights with Chrome Bezels, Emissive Lenses & Stone Guards
    for sx in (-0.58, 0.58):
        bm_add_cylinder(
            bm_chrome, 0.145, 0.135, 0.16, (sx, 1.92, 0.88), (math.radians(90), 0, 0), segments=20
        )
        bm_add_cylinder(
            bm_lamp, 0.118, 0.118, 0.05, (sx, 1.985, 0.88), (math.radians(90), 0, 0), segments=18
        )
        # Protective cross-bar stone guard over headlight
        bm_add_tube(bm_dark, (sx - 0.13, 2.02, 0.88), (sx + 0.13, 2.02, 0.88), 0.009, segments=6)
        bm_add_tube(bm_dark, (sx, 2.02, 0.75), (sx, 2.02, 1.01), 0.009, segments=6)

    # 6. Sculpted Flared Wheel Arches (4 curved multi-segment fenders)
    for sy_idx, wy in enumerate((1.28, -1.28)):
        arch_r_in = 0.57
        arch_r_out = 0.64
        for sx in (-1, 1):
            # Sweep an arch over the wheel from -55 deg to +55 deg
            steps = 10
            arch_loops = []
            for k in range(steps + 1):
                t = k / steps
                ang = math.radians(-55.0 + t * 110.0)
                cy = wy + math.sin(ang) * arch_r_in
                cz = 0.43 + math.cos(ang) * arch_r_in
                cy_o = wy + math.sin(ang) * arch_r_out
                cz_o = 0.43 + math.cos(ang) * arch_r_out

                x_inner = sx * 0.72
                x_mid = sx * 1.04
                x_outer = sx * 1.15
                if sx > 0:
                    loop = [
                        (x_inner, cy, cz),
                        (x_outer, cy, cz - 0.02),
                        (x_outer, cy_o, cz_o - 0.03),
                        (x_mid, cy_o, cz_o + 0.02),
                        (x_inner, cy_o, cz_o + 0.01),
                    ]
                else:
                    loop = [
                        (x_inner, cy_o, cz_o + 0.01),
                        (x_mid, cy_o, cz_o + 0.02),
                        (x_outer, cy_o, cz_o - 0.03),
                        (x_outer, cy, cz - 0.02),
                        (x_inner, cy, cz),
                    ]
                arch_loops.append(loop)
            bm_add_prism_loft(bm_accent, arch_loops, close_ends=True)

    # 7. Rear Cargo Deck, Armored Tailgate & Taillights
    bm_add_box(bm_body, (1.44, 0.94, 0.16), (0, -1.36, 0.86))
    bm_add_box(bm_dark, (1.38, 0.14, 0.36), (0, -1.80, 0.82))
    # Rear louvered engine vents
    for i in range(4):
        bm_add_box(bm_rust, (0.54, 0.05, 0.025), (0, -1.86, 0.72 + i * 0.055), (math.radians(-22), 0, 0))
    # Rear Taillight Housings + Emissive Brake Lights
    for sx in (-0.54, 0.54):
        bm_add_box(bm_dark, (0.38, 0.08, 0.16), (sx, -1.84, 0.84))
        bm_add_box(bm_brake, (0.32, 0.05, 0.10), (sx, -1.875, 0.84))
    # Rear Tubular Bumper
    bm_add_polyline_tube(
        bm_dark,
        [
            (-0.78, -1.82, 0.64),
            (-0.70, -1.94, 0.64),
            (0.70, -1.94, 0.64),
            (0.78, -1.82, 0.64),
        ],
        0.038,
        segments=10,
    )


def build_front_bumper_and_winch(bucket):
    """Heavy-duty front bumper, chrome bullbar, electric winch drum, fairlead & tow hooks."""
    bm_chrome = bucket.get("chrome")
    bm_dark = bucket.get("dark")
    bm_cable = bucket.get("cable")
    bm_caliper = bucket.get("caliper")

    # Stamped Steel Front Bumper Beam
    bm_add_box(bm_dark, (1.54, 0.20, 0.16), (0, 1.98, 0.60))
    for sx in (-1, 1):
        # Angled bumper end wings
        bm_add_box(
            bm_dark, (0.30, 0.18, 0.14), (sx * 0.82, 1.90, 0.62), (0, 0, sx * math.radians(-24))
        )

    # Sweeping Chrome Tubular Bullbar
    bm_add_polyline_tube(
        bm_chrome,
        [
            (-0.84, 1.96, 0.66),
            (-0.72, 2.06, 0.68),
            (0.72, 2.06, 0.68),
            (0.84, 1.96, 0.66),
        ],
        0.042,
        segments=12,
    )
    # Upper Stinger / Brush Hoop
    bm_add_polyline_tube(
        bm_chrome,
        [
            (-0.56, 2.02, 0.68),
            (-0.48, 2.08, 1.02),
            (0.48, 2.08, 1.02),
            (0.56, 2.02, 0.68),
        ],
        0.034,
        segments=12,
    )
    # Side headlight guard wings
    for sx in (-1, 1):
        bm_add_tube(bm_chrome, (sx * 0.82, 1.96, 0.66), (sx * 0.50, 2.06, 0.98), 0.028, segments=10)
        bm_add_tube(bm_chrome, (sx * 0.42, 1.92, 0.54), (sx * 0.44, 2.06, 0.68), 0.030, segments=8)

    # Electric Winch Assembly mounted at (0, 1.98, 0.72)
    # Winch mounting plate
    bm_add_box(bm_dark, (0.58, 0.24, 0.04), (0, 1.98, 0.66))
    # Winch motor (left) and planetary gearbox (right)
    bm_add_cylinder(bm_dark, 0.085, 0.085, 0.16, (-0.24, 1.98, 0.76), (0, math.radians(90), 0), segments=14)
    bm_add_cylinder(bm_dark, 0.082, 0.082, 0.14, (0.23, 1.98, 0.76), (0, math.radians(90), 0), segments=14)
    # Drum side flanges
    for fx in (-0.15, 0.15):
        bm_add_cylinder(bm_chrome, 0.095, 0.095, 0.018, (fx, 1.98, 0.76), (0, math.radians(90), 0), segments=16)
    # Tie rods across top of winch
    for tz in (0.83, 0.70):
        bm_add_tube(bm_chrome, (-0.16, 1.92, tz), (0.16, 1.92, tz), 0.012, segments=6)
    # Helical wound steel winch cable on drum
    bm_add_cylinder(bm_cable, 0.068, 0.068, 0.28, (0, 1.98, 0.76), (0, math.radians(90), 0), segments=16)
    bm_add_helix(bm_cable, (-0.13, 1.98, 0.76), (0.13, 1.98, 0.76), 0.072, 0.0085, turns=9, steps_per_turn=12, wire_segs=5)

    # Roller Fairlead at front of bumper
    bm_add_box(bm_dark, (0.30, 0.05, 0.11), (0, 2.09, 0.73))
    for fz in (0.765, 0.695):
        bm_add_cylinder(bm_chrome, 0.016, 0.016, 0.24, (0, 2.115, fz), (0, math.radians(90), 0), segments=8)
    for fx in (-0.125, 0.125):
        bm_add_cylinder(bm_chrome, 0.016, 0.016, 0.09, (fx, 2.115, 0.73), (0, 0, 0), segments=8)

    # Forged Winch Hook protruding from fairlead
    bm_add_polyline_tube(
        bm_caliper,
        [
            (0.0, 2.12, 0.73),
            (0.0, 2.18, 0.72),
            (0.0, 2.21, 0.66),
            (0.0, 2.17, 0.61),
            (0.0, 2.13, 0.64),
        ],
        0.016,
        segments=8,
    )

    # Twin Front Recovery Tow Hooks / D-Ring Shackles
    for sx in (-0.44, 0.44):
        bm_add_box(bm_dark, (0.06, 0.10, 0.09), (sx, 2.08, 0.56))
        bm_add_polyline_tube(
            bm_caliper,
            [
                (sx - 0.032, 2.10, 0.56),
                (sx - 0.042, 2.16, 0.51),
                (sx, 2.18, 0.47),
                (sx + 0.042, 2.16, 0.51),
                (sx + 0.032, 2.10, 0.56),
            ],
            0.016,
            segments=8,
        )
        # Shackle pin
        bm_add_cylinder(bm_chrome, 0.014, 0.014, 0.10, (sx, 2.10, 0.56), (0, math.radians(90), 0), segments=8)


def build_suspension(bucket):
    """Visible double-wishbone A-arms, CV axles, knuckles, calipers & helical coilovers (all 4 corners)."""
    bm_dark = bucket.get("dark")
    bm_rust = bucket.get("rust")
    bm_gun = bucket.get("gunmetal")
    bm_chrome = bucket.get("chrome")
    bm_spring = bucket.get("spring")
    bm_caliper = bucket.get("caliper")
    bm_tire = bucket.get("tire")

    corners = [
        (-1,  1,  1.28),  # FL
        ( 1,  1,  1.28),  # FR
        (-1, -1, -1.28),  # RL
        ( 1, -1, -1.28),  # RR
    ]
    for sx, sy, wy in corners:
        # Upper A-arm (tubular wishbone)
        u_front = (sx * 0.45, wy + 0.19, 0.62)
        u_rear = (sx * 0.45, wy - 0.19, 0.62)
        u_joint = (sx * 0.85, wy, 0.57)
        bm_add_tube(bm_dark, u_front, u_joint, 0.022, segments=8)
        bm_add_tube(bm_dark, u_rear, u_joint, 0.022, segments=8)
        bm_add_tube(bm_dark, (sx * 0.63, wy + 0.10, 0.60), (sx * 0.63, wy - 0.10, 0.60), 0.015, segments=6)

        # Lower A-arm (heavier reinforced tubular wishbone)
        l_front = (sx * 0.44, wy + 0.23, 0.37)
        l_rear = (sx * 0.44, wy - 0.23, 0.37)
        l_joint = (sx * 0.86, wy, 0.29)
        bm_add_tube(bm_rust, l_front, l_joint, 0.028, segments=8)
        bm_add_tube(bm_rust, l_rear, l_joint, 0.028, segments=8)
        bm_add_tube(bm_rust, (sx * 0.64, wy + 0.12, 0.33), (sx * 0.64, wy - 0.12, 0.33), 0.020, segments=6)

        # Chassis pivot brackets
        for py in (wy + 0.20, wy - 0.20):
            bm_add_box(bm_dark, (0.06, 0.05, 0.07), (sx * 0.44, py, 0.62))
            bm_add_box(bm_dark, (0.06, 0.06, 0.08), (sx * 0.44, py, 0.37))

        # Steering Knuckle / Upright Hub Carrier (non-spinning)
        bm_add_tube(bm_gun, u_joint, l_joint, 0.036, segments=8)
        bm_add_cylinder(bm_gun, 0.075, 0.075, 0.08, (sx * 0.86, wy, 0.43), (0, math.radians(90), 0), segments=12)

        # Non-spinning 4-Piston Brake Caliper straddling the inner wheel brake rotor
        cal_y = wy - sy * 0.13
        bm_add_box(bm_caliper, (0.075, 0.095, 0.15), (sx * 0.90, cal_y, 0.47), (sy * math.radians(18), 0, 0))

        # CV Half-Shaft Axle + Ribbed Rubber CV Boots
        bm_add_tube(bm_gun, (sx * 0.28, wy, 0.44), (sx * 0.86, wy, 0.43), 0.024, segments=8)
        for bx in (0.34, 0.78):
            bm_add_cylinder(bm_tire, 0.048, 0.036, 0.09, (sx * bx, wy, 0.435), (0, math.radians(90), 0), segments=10)

        # Steering Tie Rod on front axle
        if sy > 0:
            bm_add_tube(bm_chrome, (sx * 0.36, wy - 0.14, 0.46), (sx * 0.84, wy - 0.10, 0.45), 0.015, segments=6)

        # Coilover Shock Absorber with True Helical Spring
        shock_top = Vector((sx * 0.56, wy - sy * 0.05, 0.96))
        shock_bot = Vector((sx * 0.78, wy - sy * 0.05, 0.34))
        shock_mid = shock_top.lerp(shock_bot, 0.52)

        # Upper shock tower bracket
        bm_add_box(bm_dark, (0.08, 0.10, 0.10), (shock_top.x, shock_top.y, shock_top.z + 0.03))
        # Upper shock body (anodized gunmetal) + external piggyback reservoir
        bm_add_tube(bm_gun, shock_top, shock_mid, 0.036, segments=12)
        res_top = shock_top + Vector((0, -sy * 0.075, -0.04))
        res_bot = shock_mid + Vector((0, -sy * 0.075, 0.05))
        bm_add_tube(bm_chrome, res_top, res_bot, 0.024, segments=10)
        # Chrome damper piston shaft
        bm_add_tube(bm_chrome, shock_mid, shock_bot, 0.017, segments=10)
        # Upper & lower spring perches
        perch_top = shock_top.lerp(shock_bot, 0.14)
        perch_bot = shock_top.lerp(shock_bot, 0.84)
        axis_rot = (shock_bot - shock_top).to_track_quat("Z", "Y").to_euler()
        bm_add_cylinder(bm_dark, 0.070, 0.070, 0.024, perch_top, axis_rot, segments=12)
        bm_add_cylinder(bm_dark, 0.070, 0.070, 0.024, perch_bot, axis_rot, segments=12)

        # True 3D Helical Coil Spring!
        bm_add_helix(
            bm_spring,
            perch_top,
            perch_bot,
            coil_radius=0.060,
            wire_radius=0.013,
            turns=7.5,
            steps_per_turn=14,
            wire_segs=6,
        )


def build_rollcage_roof_and_cargo(bucket, mats, chassis_parent):
    """Tubular roll cage with cross-braces & gussets, windshield, lightbar, roof rack, spare wheel, traction boards, crate & jerrycan."""
    bm_dark = bucket.get("dark")
    bm_rust = bucket.get("rust")
    bm_chrome = bucket.get("chrome")
    bm_lamp = bucket.get("lamp")
    bm_cargo = bucket.get("cargo")
    bm_jerry = bucket.get("jerry")
    bm_traction = bucket.get("traction")
    bm_tire = bucket.get("tire")
    bm_accent = bucket.get("accent")

    # 1. Tubular Roll Cage (connected spaceframe)
    a_bot_l, a_bot_r = (-0.72, 0.72, 0.90), (0.72, 0.72, 0.90)
    a_top_l, a_top_r = (-0.66, 0.34, 1.96), (0.66, 0.34, 1.96)
    b_bot_l, b_bot_r = (-0.74, -0.88, 0.92), (0.74, -0.88, 0.92)
    b_top_l, b_top_r = (-0.66, -0.82, 1.96), (0.66, -0.82, 1.96)
    c_bot_l, c_bot_r = (-0.66, -1.72, 0.98), (0.66, -1.72, 0.98)

    main_tubes = [
        (a_bot_l, a_top_l),
        (a_bot_r, a_top_r),
        (b_bot_l, b_top_l),
        (b_bot_r, b_top_r),
        (a_top_l, b_top_l),
        (a_top_r, b_top_r),
        (a_top_l, a_top_r),
        (b_top_l, b_top_r),
        (b_top_l, c_bot_l),
        (b_top_r, c_bot_r),
        # Mid roof crossbar
        ((-0.66, -0.24, 1.96), (0.66, -0.24, 1.96)),
        # Lower door intrusion bars
        ((-0.73, 0.66, 1.02), (-0.74, -0.84, 1.04)),
        ((0.73, 0.66, 1.02), (0.74, -0.84, 1.04)),
        # Harness bar behind seats
        ((-0.71, -0.86, 1.24), (0.71, -0.86, 1.24)),
        # Rear deck tie bar
        (c_bot_l, c_bot_r),
    ]
    for p1, p2 in main_tubes:
        bm_add_tube(bm_dark, p1, p2, 0.040, segments=10)

    # Diagonal Cross-Braces (B-pillar X-brace + Roof diagonal + Rear deck X-brace)
    braces = [
        # B-pillar X-brace behind cockpit
        ((-0.70, -0.85, 1.26), (0.66, -0.82, 1.94)),
        ((0.70, -0.85, 1.26), (-0.66, -0.82, 1.94)),
        # Roof diagonal brace
        ((-0.64, 0.32, 1.96), (0.64, -0.80, 1.96)),
        # Rear upper X-brace clearing the cargo crate & jerrycan
        ((-0.66, -0.84, 1.92), (0.66, -1.36, 1.44)),
        ((0.66, -0.84, 1.92), (-0.66, -1.36, 1.44)),
        # Side knee braces from A-pillar to hood cowl
        ((-0.70, 0.62, 1.20), (-0.54, 1.18, 0.98)),
        ((0.70, 0.62, 1.20), (0.54, 1.18, 0.98)),
    ]
    for p1, p2 in braces:
        bm_add_tube(bm_dark, p1, p2, 0.026, segments=8)

    # Corner Gusset Plates (welded triangular reinforcement plates at cage joints)
    def add_gusset(p_corner, p_arm1, p_arm2, thickness=0.016):
        c = Vector(p_corner)
        a1 = c.lerp(Vector(p_arm1), 0.24)
        a2 = c.lerp(Vector(p_arm2), 0.24)
        normal = (a1 - c).cross(a2 - c)
        if normal.length < 1e-5:
            return
        normal = normal.normalized() * (thickness * 0.5)
        v_top = [bm_rust.verts.new(p + normal) for p in (c, a1, a2)]
        v_bot = [bm_rust.verts.new(p - normal) for p in (c, a1, a2)]
        bm_rust.faces.new(v_top)
        bm_rust.faces.new(list(reversed(v_bot)))
        for i in range(3):
            inext = (i + 1) % 3
            bm_rust.faces.new((v_top[i], v_bot[i], v_bot[inext], v_top[inext]))

    add_gusset(a_top_l, a_bot_l, a_top_r)
    add_gusset(a_top_r, a_bot_r, a_top_l)
    add_gusset(b_top_l, b_bot_l, b_top_r)
    add_gusset(b_top_r, b_bot_r, b_top_l)
    add_gusset(b_top_l, a_top_l, b_bot_l)
    add_gusset(b_top_r, a_top_r, b_bot_r)

    # 2. Framed Windshield (MUST be named "Windshield" with material "Mat_Windshield"!)
    bm_ws = bmesh.new()
    bm_add_box(bm_ws, (1.30, 0.036, 0.78), (0, 0.54, 1.48), (math.radians(20), 0, 0))
    ws_obj = finalize_mesh("Windshield", bm_ws, mats["glass"], smooth=False)
    ws_obj.parent = chassis_parent

    # Windshield rubber/steel surround frame + twin wipers
    ws_rot = (math.radians(20), 0, 0)
    bm_add_box(bm_dark, (1.36, 0.055, 0.045), (0, 0.67, 1.10), ws_rot)
    bm_add_box(bm_dark, (1.34, 0.055, 0.045), (0, 0.41, 1.85), ws_rot)
    for sx in (-0.30, 0.24):
        bm_add_tube(bm_dark, (sx, 0.69, 1.12), (sx + 0.34, 0.59, 1.40), 0.010, segments=6)

    # 3. Roof LED Lightbar (housing + cooling fins + emissive lens)
    bm_add_box(bm_dark, (1.16, 0.14, 0.11), (0, 0.40, 2.04))
    bm_add_box(bm_chrome, (1.12, 0.06, 0.08), (0, 0.35, 2.04))
    bm_add_box(bm_lamp, (1.06, 0.035, 0.065), (0, 0.465, 2.04))
    # Lightbar mounting brackets
    for sx in (-0.56, 0.56):
        bm_add_box(bm_dark, (0.04, 0.08, 0.10), (sx, 0.37, 1.99))

    # 4. Roof Expedition Rack (tubular basket + floor slats)
    rack_z0, rack_z1 = 2.03, 2.15
    rack_pts_bot = [(-0.66, 0.22, rack_z0), (0.66, 0.22, rack_z0), (0.66, -0.88, rack_z0), (-0.66, -0.88, rack_z0)]
    rack_pts_top = [(-0.68, 0.24, rack_z1), (0.68, 0.24, rack_z1), (0.68, -0.90, rack_z1), (-0.68, -0.90, rack_z1)]
    bm_add_polyline_tube(bm_dark, rack_pts_bot, 0.022, segments=8, closed=True)
    bm_add_polyline_tube(bm_dark, rack_pts_top, 0.020, segments=8, closed=True)
    for pb, pt in zip(rack_pts_bot, rack_pts_top):
        bm_add_tube(bm_dark, pb, pt, 0.018, segments=6)
        bm_add_tube(bm_dark, (pb[0], pb[1], 1.96), pb, 0.022, segments=6)
    # Longitudinal floor slats
    for rx in (-0.48, -0.24, 0.0, 0.24, 0.48):
        bm_add_tube(bm_dark, (rx, 0.22, rack_z0), (rx, -0.88, rack_z0), 0.014, segments=6)

    # 5. Mounted Spare Off-Road Wheel on Roof Rack (right-rear of rack)
    spare_loc = Vector((0.18, -0.34, 2.21))
    spare_rot = Euler((math.radians(8), math.radians(-4), 0), "XYZ")
    spare_m = Matrix.Translation(spare_loc) @ spare_rot.to_matrix().to_4x4()
    # Tire body
    bmesh.ops.create_cone(
        bm_tire,
        cap_ends=True,
        cap_tris=False,
        segments=20,
        radius1=0.34,
        radius2=0.34,
        depth=0.24,
        matrix=spare_m,
    )
    # Spare rim & hub
    bmesh.ops.create_cone(
        bm_chrome,
        cap_ends=True,
        cap_tris=False,
        segments=14,
        radius1=0.19,
        radius2=0.19,
        depth=0.255,
        matrix=spare_m,
    )
    bmesh.ops.create_cone(
        bm_dark,
        cap_ends=True,
        cap_tris=False,
        segments=10,
        radius1=0.09,
        radius2=0.09,
        depth=0.27,
        matrix=spare_m,
    )
    # Spare tire treads (12 chunky lugs)
    for k in range(12):
        ang = (k / 12.0) * math.tau
        lug_local = Matrix.Translation((math.cos(ang) * 0.34, math.sin(ang) * 0.34, 0)) @ Euler((0, 0, ang), "XYZ").to_matrix().to_4x4()
        bmesh.ops.create_cube(
            bm_tire,
            size=1.0,
            matrix=spare_m @ lug_local @ Matrix.Diagonal((0.045, 0.085, 0.21, 1.0)),
        )
    # Tie-down Y-strap over spare tire
    bm_add_tube(bm_accent, (0.18, -0.34, 2.36), (-0.22, -0.78, 2.14), 0.014, segments=6)
    bm_add_tube(bm_accent, (0.18, -0.34, 2.36), (0.56, -0.78, 2.14), 0.014, segments=6)
    bm_add_tube(bm_accent, (0.18, -0.34, 2.36), (0.18, 0.14, 2.14), 0.014, segments=6)

    # 6. Pair of Recovery Traction Boards strapped to left side of roof rack
    for stack_i in range(2):
        bz = 2.09 + stack_i * 0.048
        bm_add_box(bm_traction, (0.30, 0.96, 0.032), (-0.46, -0.34, bz))
        # Grip teeth ribs across the traction board
        for rib in range(7):
            ry = -0.74 + rib * 0.13
            bm_add_box(bm_traction, (0.26, 0.035, 0.018), (-0.46, ry, bz + 0.020))

    # 7. Rear Expedition Ammo / Cargo Crate + Detailed Red Jerrycan
    # Cargo crate at (0.18, -1.36, 1.15)
    bm_add_box(bm_cargo, (0.86, 0.62, 0.44), (0.18, -1.36, 1.15))
    # Lid overhang + reinforcement ribs + chrome latches
    bm_add_box(bm_cargo, (0.90, 0.66, 0.07), (0.18, -1.36, 1.38))
    for rx in (-0.12, 0.18, 0.48):
        bm_add_box(bm_dark, (0.045, 0.64, 0.45), (rx, -1.36, 1.15))
    for lx in (-0.02, 0.38):
        bm_add_box(bm_chrome, (0.06, 0.04, 0.09), (lx, -1.68, 1.33))

    # Detailed Red Jerrycan at (-0.46, -1.36, 1.20)
    jc_x, jc_y, jc_z = -0.46, -1.36, 1.20
    bm_add_box(bm_jerry, (0.22, 0.36, 0.46), (jc_x, jc_y, jc_z))
    # Side X-embossing ribs
    for sx_j in (-0.115, 0.115):
        bm_add_tube(bm_jerry, (jc_x + sx_j, jc_y - 0.12, jc_z - 0.14), (jc_x + sx_j, jc_y + 0.12, jc_z + 0.14), 0.014, segments=6)
        bm_add_tube(bm_jerry, (jc_x + sx_j, jc_y - 0.12, jc_z + 0.14), (jc_x + sx_j, jc_y + 0.12, jc_z - 0.14), 0.014, segments=6)
    # Triple carry handle bars on top
    for hx in (-0.06, 0.0, 0.06):
        bm_add_tube(bm_jerry, (jc_x + hx, jc_y - 0.14, jc_z + 0.27), (jc_x + hx, jc_y + 0.08, jc_z + 0.27), 0.014, segments=6)
    bm_add_tube(bm_jerry, (jc_x - 0.06, jc_y - 0.14, jc_z + 0.23), (jc_x - 0.06, jc_y - 0.14, jc_z + 0.27), 0.014, segments=6)
    bm_add_tube(bm_jerry, (jc_x + 0.06, jc_y - 0.14, jc_z + 0.23), (jc_x + 0.06, jc_y - 0.14, jc_z + 0.27), 0.014, segments=6)
    # Angled filler neck & cap
    bm_add_cylinder(bm_dark, 0.036, 0.036, 0.09, (jc_x, jc_y + 0.13, jc_z + 0.27), (math.radians(-22), 0, 0), segments=10)
    # Steel retention strap around jerrycan
    bm_add_box(bm_dark, (0.25, 0.39, 0.04), (jc_x, jc_y, jc_z + 0.02))


def build_cockpit_interior(bucket):
    """Detailed cockpit: sculpted bucket seats with bolsters & harnesses, steering wheel & column, gauge cluster, gear shifter."""
    bm_seat = bucket.get("seat")
    bm_bolster = bucket.get("bolster")
    bm_dark = bucket.get("dark")
    bm_chrome = bucket.get("chrome")
    bm_gun = bucket.get("gunmetal")
    bm_gauge = bucket.get("gauge")
    bm_caliper = bucket.get("caliper")

    # 1. Sculpted Twin Bucket Seats with Side Bolsters & Racing Harnesses
    for sx in (-0.39, 0.39):
        # Seat rail mounts
        for rx in (-0.18, 0.18):
            bm_add_box(bm_dark, (0.045, 0.50, 0.16), (sx + rx, -0.14, 0.64))
        # Center cushion
        bm_add_box(bm_seat, (0.34, 0.50, 0.13), (sx, -0.10, 0.78), (math.radians(6), 0, 0))
        # Raised thigh side bolsters
        for bx in (-0.21, 0.21):
            bm_add_box(bm_bolster, (0.11, 0.52, 0.19), (sx + bx, -0.10, 0.82), (math.radians(6), bx * 0.45, 0))
        # Contoured backrest center
        bm_add_box(bm_seat, (0.34, 0.12, 0.64), (sx, -0.42, 1.12), (math.radians(-16), 0, 0))
        # Raised torso side bolsters
        for bx in (-0.21, 0.21):
            bm_add_box(
                bm_bolster,
                (0.11, 0.18, 0.58),
                (sx + bx, -0.38, 1.12),
                (math.radians(-16), 0, -bx * 0.75),
            )
        # Integrated headrest
        bm_add_box(bm_bolster, (0.28, 0.12, 0.22), (sx, -0.52, 1.50), (math.radians(-10), 0, 0))
        # 4-point red racing harness shoulder straps
        for hx in (-0.10, 0.10):
            bm_add_tube(bm_caliper, (sx + hx, -0.44, 1.40), (sx + hx * 0.7, -0.26, 0.92), 0.018, segments=6)

    # 2. Multi-Tier Dashboard & Gauge Cluster Pods
    bm_add_box(bm_dark, (1.38, 0.36, 0.22), (0, 0.56, 1.02), (math.radians(6), 0, 0))
    # Dashboard upper cowl lip
    bm_add_box(bm_bolster, (1.36, 0.28, 0.06), (0, 0.58, 1.14))
    # Driver Gauge Cluster Hood (left side, x = -0.39)
    bm_add_box(bm_dark, (0.44, 0.18, 0.14), (-0.39, 0.46, 1.17), (math.radians(-12), 0, 0))
    # 3 Recessed Circular Gauge Pods (tach, speedo, boost)
    for gx, gr in [(-0.50, 0.044), (-0.39, 0.056), (-0.28, 0.044)]:
        bm_add_cylinder(bm_chrome, gr, gr, 0.035, (gx, 0.39, 1.17), (math.radians(78), 0, 0), segments=14)
        bm_add_cylinder(bm_gauge, gr * 0.84, gr * 0.84, 0.02, (gx, 0.376, 1.17), (math.radians(78), 0, 0), segments=12)

    # Center Expedition GPS / Telemetry Display Pod
    bm_add_box(bm_dark, (0.24, 0.06, 0.16), (0.0, 0.42, 1.12), (math.radians(-18), 0, 0))
    bm_add_box(bm_gauge, (0.20, 0.02, 0.12), (0.0, 0.395, 1.12), (math.radians(-18), 0, 0))

    # Passenger Grab Bar (right side)
    bm_add_polyline_tube(
        bm_chrome,
        [(0.24, 0.42, 1.06), (0.24, 0.33, 1.06), (0.58, 0.33, 1.06), (0.58, 0.42, 1.06)],
        0.016,
        segments=8,
    )

    # 3. Steering Column & 3-Spoke Deep-Dish Rally Steering Wheel
    sw_center = Vector((-0.39, 0.26, 1.14))
    col_base = Vector((-0.39, 0.54, 1.02))
    bm_add_tube(bm_gun, col_base, sw_center, 0.032, segments=10)

    # Steering wheel orientation facing driver
    sw_axis = (sw_center - col_base).normalized()
    sw_rot = sw_axis.to_track_quat("Z", "Y").to_matrix().to_4x4()
    sw_m = Matrix.Translation(sw_center) @ sw_rot

    # Torus rim (18 ring segments)
    rim_pts = []
    for k in range(18):
        ang = (k / 18.0) * math.tau
        rim_pts.append(sw_m @ Vector((math.cos(ang) * 0.165, math.sin(ang) * 0.165, 0.035)))
    bm_add_polyline_tube(bm_bolster, rim_pts, 0.019, segments=8, closed=True)
    # Red top-center rally alignment marker
    top_marker_loc = sw_m @ Vector((0.0, 0.165, 0.035))
    bm_add_box(bm_caliper, (0.035, 0.042, 0.042), top_marker_loc)

    # Hub & 3 chrome spokes
    bmesh.ops.create_cone(
        bm_dark, cap_ends=True, cap_tris=False, segments=12, radius1=0.045, radius2=0.040, depth=0.04, matrix=sw_m
    )
    for ang_deg in (20, 160, 270):
        ang = math.radians(ang_deg)
        p_end = sw_m @ Vector((math.cos(ang) * 0.155, math.sin(ang) * 0.155, 0.030))
        bm_add_tube(bm_chrome, sw_center, p_end, 0.014, segments=6)

    # 4. Center Tunnel Console, Sequential Gear Shifter & Handbrake
    bm_add_box(bm_dark, (0.24, 1.04, 0.24), (0.0, -0.04, 0.68))
    # Shifter boot + chrome stalk + red rally shift knob
    bm_add_cylinder(bm_bolster, 0.065, 0.032, 0.08, (0.0, 0.16, 0.83), segments=10)
    bm_add_tube(bm_chrome, (0.0, 0.16, 0.85), (0.0, 0.10, 1.08), 0.013, segments=8)
    bmesh.ops.create_icosphere(
        bm_caliper, subdivisions=2, radius=0.032, matrix=Matrix.Translation((0.0, 0.10, 1.09))
    )
    # Drift/rally hydraulic handbrake lever
    bm_add_tube(bm_chrome, (-0.06, 0.02, 0.82), (-0.06, -0.06, 1.04), 0.012, segments=6)
    bm_add_cylinder(bm_bolster, 0.019, 0.019, 0.09, (-0.06, -0.06, 1.04), (math.radians(-20), 0, 0), segments=8)


def build_quad_exhaust(bucket):
    """Quad chrome exhaust headers, collectors & hollow flared tailpipes exiting at x in (-0.42,-0.24,0.24,0.42), y=-1.94, z=0.58."""
    bm_chrome = bucket.get("chrome")
    bm_rust = bucket.get("rust")
    bm_dark = bucket.get("dark")

    # Twin under-deck exhaust mufflers / collectors
    for sx in (-0.33, 0.33):
        bm_add_cylinder(
            bm_rust, 0.095, 0.095, 0.42, (sx, -1.48, 0.62), (math.radians(90), 0, 0), segments=12
        )
        # Header feeds from engine bay
        bm_add_polyline_tube(
            bm_chrome,
            [
                (sx * 0.72, -1.06, 0.76),
                (sx * 0.90, -1.18, 0.68),
                (sx, -1.30, 0.62),
            ],
            0.042,
            segments=10,
        )

    # Quad Chrome Tailpipes exiting cleanly at exact Three.js nitro flame coordinates
    for sx in (-0.42, -0.24, 0.24, 0.42):
        # Connecting header bend from muffler to tailpipe base
        muff_x = -0.33 if sx < 0 else 0.33
        bm_add_polyline_tube(
            bm_chrome,
            [
                (muff_x, -1.66, 0.62),
                (sx, -1.76, 0.60),
            ],
            0.046,
            segments=10,
        )
        # Hollow flared chrome tailpipe centered around (sx, -1.94, 0.58), mouth at y=-2.10, z=0.56
        bm_add_hollow_pipe(
            bm_chrome,
            (sx, -1.76, 0.60),
            (sx, -2.10, 0.56),
            outer_r=0.056,
            inner_r=0.044,
            segments=16,
            flare=1.12,
        )
        # Dark interior baffle plug so you don't see through the pipe
        bm_add_cylinder(
            bm_dark, 0.043, 0.043, 0.04, (sx, -1.82, 0.59), (math.radians(84), 0, 0), segments=12
        )


def build_antenna_and_flag(bucket, mats, chassis_parent):
    """Whip antenna with spring base + subdivided tattered red expedition flag named BuggyFlag."""
    bm_chrome = bucket.get("chrome")
    bm_dark = bucket.get("dark")
    bm_lamp = bucket.get("lamp")

    # Antenna mount bracket + coiled spring base
    base_pt = Vector((0.72, -1.08, 1.02))
    spring_top = Vector((0.725, -1.10, 1.16))
    tip_pt = Vector((0.76, -1.24, 3.05))
    bm_add_cylinder(bm_dark, 0.034, 0.034, 0.05, base_pt, segments=10)
    bm_add_helix(bm_chrome, base_pt, spring_top, 0.022, 0.006, turns=5, steps_per_turn=10, wire_segs=5)
    # Tapered whip mast
    bm_add_tube(bm_chrome, spring_top, tip_pt, 0.013, segments=8)
    # Small beacon tip
    bmesh.ops.create_icosphere(bm_lamp, subdivisions=1, radius=0.028, matrix=Matrix.Translation(tip_pt))
    # Flag attachment grommet rings on pole
    for rz in (2.54, 2.74, 2.94):
        bm_add_cylinder(bm_dark, 0.020, 0.020, 0.02, (0.76, -1.24, rz), segments=8)

    # Subdivided Tattered Red Expedition Flag ("BuggyFlag", material "Mat_FlagSSS")
    # Origin MUST stay at (0, 0, 0) so Three.js vertex shader `clamp((position.z - 1.24) / 0.92, 0, 1)`
    # pins the leading edge at Blender y = -1.24 and flutters along -Y!
    bm = bmesh.new()
    cols, rows = 16, 8
    flag_len, flag_h = 0.92, 0.46
    verts = []
    for c in range(cols + 1):
        u = c / cols
        row_v = []
        for r in range(rows + 1):
            v = r / rows
            # Taper into a weathered desert swallowtail pennant
            taper = 1.0 - 0.34 * u
            # Swallowtail V-notch + tattered edge notches at trailing end
            notch = 0.0
            if u > 0.78:
                tail_w = (u - 0.78) / 0.22
                swallow = 0.16 * math.sin(v * math.pi)
                tatter = 0.045 * abs(math.sin(v * math.pi * 3.5))
                notch = (swallow + tatter) * tail_w
            px = 0.76 + math.sin(u * 4.2) * 0.040 * u
            py = -1.24 - (u * flag_len - notch)
            pz = 2.74 + (v - 0.5) * flag_h * taper
            row_v.append(bm.verts.new((px, py, pz)))
        verts.append(row_v)

    for c in range(cols):
        for r in range(rows):
            bm.faces.new((verts[c][r], verts[c + 1][r], verts[c + 1][r + 1], verts[c][r + 1]))

    flag_obj = finalize_mesh("BuggyFlag", bm, mats["flag"], smooth=True, auto_smooth_deg=60.0)
    flag_obj.parent = chassis_parent


def build_hero_wheels(mats):
    """Build 4 upgraded off-road wheels with exact names/positions, deep-dish 6-spoke rims, brake rotors & chunky treads."""
    wheel_specs = [
        ("Wheel_FL", (-1.02,  1.28, 0.43), -1),
        ("Wheel_FR", ( 1.02,  1.28, 0.43),  1),
        ("Wheel_RL", (-1.02, -1.28, 0.43), -1),
        ("Wheel_RR", ( 1.02, -1.28, 0.43),  1),
    ]

    for wname, (wx, wy, wz), side_x in wheel_specs:
        wroot = bpy.data.objects.new(wname, None)
        wroot.location = (wx, wy, wz)
        bpy.context.collection.objects.link(wroot)

        wbucket = MaterialBucket(mats)
        bm_tire = wbucket.get("tire")
        bm_chrome = wbucket.get("chrome")
        bm_dark = wbucket.get("dark")
        bm_gun = wbucket.get("gunmetal")

        # 1. Sculpted Off-Road Tire Carcass (lathed profile around X axis)
        # Half-width = 0.175, outer carcass radius = 0.415, rim bead radius = 0.235
        tire_profile = [
            (-0.145, 0.232),
            (-0.175, 0.280),
            (-0.180, 0.355),
            (-0.155, 0.405),
            (-0.100, 0.416),
            ( 0.100, 0.416),
            ( 0.155, 0.405),
            ( 0.180, 0.355),
            ( 0.175, 0.280),
            ( 0.145, 0.232),
        ]
        bm_add_lathe_x(bm_tire, tire_profile, segments=28, closed_profile=True)

        # 2. Chunky Staggered Mud-Terrain Off-Road Tread Lugs (18 sets around circumference)
        num_lugs = 18
        for k in range(num_lugs):
            ang = (k / num_lugs) * math.tau
            ang_half = ((k + 0.5) / num_lugs) * math.tau

            # Center interlocking angled tread blocks (left & right of centerline)
            for bx_sign in (-1, 1):
                a = ang if bx_sign < 0 else ang_half
                ly = math.cos(a) * 0.420
                lz = math.sin(a) * 0.420
                bm_add_box(
                    bm_tire,
                    (0.115, 0.068, 0.036),
                    (bx_sign * 0.068, ly, lz),
                    (a + math.radians(90), 0, bx_sign * math.radians(16)),
                )

            # Outer shoulder & sidewall bite lugs
            for bx_sign in (-1, 1):
                a = ang_half if bx_sign < 0 else ang
                sy = math.cos(a) * 0.398
                sz = math.sin(a) * 0.398
                bm_add_box(
                    bm_tire,
                    (0.055, 0.052, 0.038),
                    (bx_sign * 0.156, sy, sz),
                    (a + math.radians(90), bx_sign * math.radians(24), 0),
                )

        # 3. Deep-Dish 6-Spoke Chrome/Alloy Rim (oriented outward toward `side_x`)
        # Stepped deep-dish outer rim barrel
        s = side_x
        rim_profile = [
            (-s * 0.140, 0.234),
            ( s * 0.152, 0.234),
            ( s * 0.162, 0.222),
            ( s * 0.150, 0.205),
            ( s * 0.055, 0.198),
            (-s * 0.135, 0.210),
        ]
        if s < 0:
            rim_profile = list(reversed(rim_profile))
        bm_add_lathe_x(bm_chrome, rim_profile, segments=24, closed_profile=True)

        # Dark Beadlock Outer Ring + 12 Chrome Perimeter Bolts
        bead_profile = [
            (s * 0.148, 0.212),
            (s * 0.166, 0.212),
            (s * 0.166, 0.242),
            (s * 0.148, 0.242),
        ]
        if s < 0:
            bead_profile = list(reversed(bead_profile))
        bm_add_lathe_x(bm_dark, bead_profile, segments=24, closed_profile=True)

        for b in range(12):
            ang = (b / 12.0) * math.tau
            by = math.cos(ang) * 0.227
            bz = math.sin(ang) * 0.227
            bm_add_cylinder(
                bm_chrome, 0.009, 0.009, 0.022, (s * 0.166, by, bz), (0, math.radians(90), 0), segments=6
            )

        # 6 Concave Sculpted Spokes radiating from recessed center hub to deep-dish barrel
        for sp in range(6):
            ang = (sp / 6.0) * math.tau
            p_hub = (s * 0.045, math.cos(ang) * 0.055, math.sin(ang) * 0.055)
            p_rim = (s * 0.125, math.cos(ang) * 0.208, math.sin(ang) * 0.208)
            bm_add_tube(bm_chrome, p_hub, p_rim, 0.024, segments=8)
            # Secondary twin-rib accent on spoke
            bm_add_tube(bm_dark, (s * 0.055, math.cos(ang) * 0.065, math.sin(ang) * 0.065),
                        (s * 0.132, math.cos(ang) * 0.195, math.sin(ang) * 0.195), 0.011, segments=6)

        # Center Hub Cap & 6 Chrome Lug Nuts
        bm_add_cylinder(
            bm_dark, 0.072, 0.062, 0.09, (s * 0.065, 0, 0), (0, math.radians(90), 0), segments=14
        )
        bm_add_cylinder(
            bm_chrome, 0.036, 0.032, 0.11, (s * 0.075, 0, 0), (0, math.radians(90), 0), segments=10
        )
        for ln in range(6):
            ang = (ln / 6.0) * math.tau + math.radians(30)
            bm_add_cylinder(
                bm_chrome,
                0.011,
                0.011,
                0.028,
                (s * 0.095, math.cos(ang) * 0.052, math.sin(ang) * 0.052),
                (0, math.radians(90), 0),
                segments=6,
            )

        # 4. Spinning Vented Brake Rotor Disc (mounted on inner wheel side)
        bm_add_cylinder(
            bm_gun, 0.165, 0.165, 0.026, (-s * 0.115, 0, 0), (0, math.radians(90), 0), segments=20
        )
        bm_add_cylinder(
            bm_dark, 0.090, 0.090, 0.042, (-s * 0.115, 0, 0), (0, math.radians(90), 0), segments=14
        )

        wbucket.build_objects(wname, wroot, bevel_keys={"tire": 0.004})


# ---------------------------------------------------------------------------
# Main Build & Export
# ---------------------------------------------------------------------------

def build_expedition_buggy():
    clear_scene()
    mats = create_materials()

    chassis = bpy.data.objects.new("BuggyChassis", None)
    bpy.context.collection.objects.link(chassis)

    bucket = MaterialBucket(mats)
    build_chassis_and_body(bucket)
    build_front_bumper_and_winch(bucket)
    build_suspension(bucket)
    build_rollcage_roof_and_cargo(bucket, mats, chassis)
    build_cockpit_interior(bucket)
    build_quad_exhaust(bucket)
    build_antenna_and_flag(bucket, mats, chassis)

    bucket.build_objects(
        "Chassis",
        chassis,
        bevel_keys={
            "body": 0.018,
            "accent": 0.014,
            "cargo": 0.014,
            "jerry": 0.016,
            "seat": 0.018,
            "bolster": 0.016,
        },
    )

    build_hero_wheels(mats)

    # Print mesh statistics before export
    total_verts = 0
    total_tris = 0
    mesh_objs = [o for o in bpy.data.objects if o.type == "MESH"]
    for obj in mesh_objs:
        m = obj.data
        m.calc_loop_triangles()
        total_verts += len(m.vertices)
        total_tris += len(m.loop_triangles)

    bpy.ops.export_scene.gltf(
        filepath=OUT_PATH,
        export_format="GLB",
        export_materials="EXPORT",
        export_normals=True,
        export_yup=True,
        export_apply=True,
    )

    size_bytes = os.path.getsize(OUT_PATH)
    size_kb = size_bytes / 1024.0
    print(f"[build_buggy] Exported: {OUT_PATH}")
    print(f"[build_buggy] File size: {size_kb:.1f} KB ({size_bytes / (1024 * 1024):.3f} MB)")
    print(f"[build_buggy] Mesh objects: {len(mesh_objs)} | Vertices: {total_verts} | Triangles: {total_tris}")
    print(f"[build_buggy] Materials: {[m.name for m in bpy.data.materials]}")
    print(f"[build_buggy] Named key nodes: {[o.name for o in bpy.data.objects if o.name in ('BuggyChassis', 'BuggyFlag', 'Windshield', 'Wheel_FL', 'Wheel_FR', 'Wheel_RL', 'Wheel_RR')]}")


if __name__ == "__main__":
    build_expedition_buggy()
