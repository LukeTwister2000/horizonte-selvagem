"""
Headless Blender 4.0 procedural 3D PBR architectural structures generator for Horizonte Selvagem.
Run via: blender --background --python scripts/blender/build_structures.py

Generates 4 high-detail architectural GLB models in public/assets/models/blender/:
  1. research_station.glb  — Field telemetry station (~4.8m x 3.8m, 6.8m mast)
  2. ranger_cabin.glb      — Rustic log ranger cabin (~11.5m x 9.0m, porch facing +Y -> -Z in Three.js)
  3. watchtower.glb        — 17m pine forest fire lookout tower with catwalk, glass cabin & hip roof
  4. radio_tower.glb       — 31m summit lattice repeater tower with chrome dish, sector panels & aviation beacon
"""

import math
import os
import random
import bpy
import bmesh
from mathutils import Vector, Euler, Matrix

OUT_DIR = os.path.abspath("public/assets/models/blender")
os.makedirs(OUT_DIR, exist_ok=True)


# ---------------------------------------------------------------------------
# Core Scene & Material Helpers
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


def export_glb(filepath):
    bpy.ops.export_scene.gltf(
        filepath=filepath,
        export_format="GLB",
        export_materials="EXPORT",
        export_normals=True,
        export_yup=True,
        export_apply=True,
    )
    size_kb = os.path.getsize(filepath) / 1024.0
    print(f"[Blender] Exported {filepath} ({size_kb:.1f} KB)")
    return size_kb


# ---------------------------------------------------------------------------
# Fast BMesh Geometry Builder (groups geometry cleanly per object/material)
# ---------------------------------------------------------------------------

class MeshBuilder:
    """Accumulates procedural geometry into a BMesh and finalizes into a Blender object."""

    def __init__(self, name, material, smooth=True):
        self.name = name
        self.material = material
        self.smooth = smooth
        self.bm = bmesh.new()

    def _transform_verts(self, verts, location=(0, 0, 0), rotation=(0, 0, 0)):
        rot_mat = Euler(rotation, "XYZ").to_matrix().to_4x4()
        trans_mat = Matrix.Translation(Vector(location))
        mat = trans_mat @ rot_mat
        bmesh.ops.transform(self.bm, matrix=mat, verts=verts)

    def add_box(self, size, location=(0, 0, 0), rotation=(0, 0, 0), bevel=0.0, bevel_segments=2):
        sx, sy, sz = size
        scale_mat = Matrix.Diagonal((sx, sy, sz, 1.0))
        ret = bmesh.ops.create_cube(self.bm, size=1.0, matrix=scale_mat)
        verts = ret["verts"]
        if bevel > 0.0:
            vert_set = set(verts)
            edges = [e for e in self.bm.edges if e.verts[0] in vert_set and e.verts[1] in vert_set]
            bev = bmesh.ops.bevel(
                self.bm,
                geom=edges,
                offset=bevel,
                segments=bevel_segments,
                affect="EDGES",
                clamp_overlap=True,
            )
            verts = [v for v in (vert_set | set(bev["verts"])) if v.is_valid]
        self._transform_verts(verts, location, rotation)
        return self

    def add_cylinder(
        self,
        radius,
        depth,
        location=(0, 0, 0),
        rotation=(0, 0, 0),
        segments=12,
        radius_top=None,
        cap_ends=True,
        bevel=0.0,
    ):
        r1 = radius
        r2 = radius if radius_top is None else radius_top
        ret = bmesh.ops.create_cone(
            self.bm,
            cap_ends=cap_ends,
            cap_tris=False,
            segments=segments,
            radius1=r1,
            radius2=r2,
            depth=depth,
        )
        verts = ret["verts"]
        if bevel > 0.0 and cap_ends:
            vert_set = set(verts)
            # Bevel only the top/bottom cap rim edges (where both verts share z)
            rim_edges = [
                e
                for e in self.bm.edges
                if e.verts[0] in vert_set
                and e.verts[1] in vert_set
                and abs(e.verts[0].co.z - e.verts[1].co.z) < 1e-4
            ]
            if rim_edges:
                bev = bmesh.ops.bevel(
                    self.bm,
                    geom=rim_edges,
                    offset=bevel,
                    segments=2,
                    affect="EDGES",
                    clamp_overlap=True,
                )
                verts = [v for v in (vert_set | set(bev["verts"])) if v.is_valid]
        self._transform_verts(verts, location, rotation)
        return self

    def add_tube(self, p1, p2, radius, radius_top=None, segments=10, cap_ends=True):
        v1 = Vector(p1)
        v2 = Vector(p2)
        diff = v2 - v1
        length = diff.length
        if length < 1e-5:
            return self
        mid = (v1 + v2) * 0.5
        rot = diff.to_track_quat("Z", "Y").to_euler()
        return self.add_cylinder(
            radius=radius,
            depth=length,
            location=mid,
            rotation=rot,
            segments=segments,
            radius_top=radius_top,
            cap_ends=cap_ends,
        )

    def add_sphere(self, radius, location=(0, 0, 0), u_segments=16, v_segments=10, scale=(1, 1, 1)):
        ret = bmesh.ops.create_uvsphere(
            self.bm,
            u_segments=u_segments,
            v_segments=v_segments,
            radius=radius,
        )
        verts = ret["verts"]
        if scale != (1, 1, 1):
            bmesh.ops.scale(self.bm, vec=Vector(scale), verts=verts)
        self._transform_verts(verts, location, (0, 0, 0))
        return self

    def add_arc_ring(
        self,
        radius,
        tube_radius,
        center,
        start_angle=0.0,
        end_angle=math.tau,
        arc_steps=16,
        tube_segments=6,
        rotation=(0, 0, 0),
    ):
        """Adds a smooth tubular arc/ring lying in the local XY plane before rotation."""
        pts = []
        for i in range(arc_steps + 1):
            t = start_angle + (end_angle - start_angle) * (i / arc_steps)
            pts.append(Vector((math.cos(t) * radius, math.sin(t) * radius, 0.0)))
        rot_mat = Euler(rotation, "XYZ").to_matrix()
        c_vec = Vector(center)
        world_pts = [c_vec + (rot_mat @ p) for p in pts]
        for i in range(len(world_pts) - 1):
            self.add_tube(world_pts[i], world_pts[i + 1], tube_radius, segments=tube_segments)
        return self

    def add_paraboloid_dish(
        self,
        radius,
        depth,
        thickness,
        location=(0, 0, 0),
        rotation=(0, 0, 0),
        radial_segs=24,
        ring_segs=7,
    ):
        """Creates a solid double-walled parabolic dish opening along +Z in local space."""
        front_rings = []
        back_rings = []
        new_verts = []

        # Center vertices
        v_fc = self.bm.verts.new((0.0, 0.0, 0.0))
        v_bc = self.bm.verts.new((0.0, 0.0, -thickness))
        new_verts.extend([v_fc, v_bc])

        for ri in range(1, ring_segs + 1):
            frac = ri / ring_segs
            r = radius * frac
            z_front = depth * (frac * frac)
            z_back = z_front - thickness * (1.0 - 0.35 * frac)
            f_ring = []
            b_ring = []
            for si in range(radial_segs):
                ang = (si / radial_segs) * math.tau
                x = math.cos(ang) * r
                y = math.sin(ang) * r
                vf = self.bm.verts.new((x, y, z_front))
                vb = self.bm.verts.new((x, y, z_back))
                f_ring.append(vf)
                b_ring.append(vb)
                new_verts.extend([vf, vb])
            front_rings.append(f_ring)
            back_rings.append(b_ring)

        # Center cap triangles
        for si in range(radial_segs):
            nsi = (si + 1) % radial_segs
            self.bm.faces.new((v_fc, front_rings[0][si], front_rings[0][nsi]))
            self.bm.faces.new((v_bc, back_rings[0][nsi], back_rings[0][si]))

        # Concentric quads
        for ri in range(len(front_rings) - 1):
            fr0, fr1 = front_rings[ri], front_rings[ri + 1]
            br0, br1 = back_rings[ri], back_rings[ri + 1]
            for si in range(radial_segs):
                nsi = (si + 1) % radial_segs
                self.bm.faces.new((fr0[si], fr1[si], fr1[nsi], fr0[nsi]))
                self.bm.faces.new((br0[si], br0[nsi], br1[nsi], br1[si]))

        # Outer rim closure
        fr_last = front_rings[-1]
        br_last = back_rings[-1]
        for si in range(radial_segs):
            nsi = (si + 1) % radial_segs
            self.bm.faces.new((fr_last[si], br_last[si], br_last[nsi], fr_last[nsi]))

        self._transform_verts(new_verts, location, rotation)
        return self

    def add_pyramid_frustum(self, base_w, base_d, top_w, top_d, height, location=(0, 0, 0)):
        """Creates a 4-sided frustum/hip roof from z=0 to z=height in local space."""
        bw, bd = base_w * 0.5, base_d * 0.5
        tw, td = top_w * 0.5, top_d * 0.5
        v = [
            self.bm.verts.new((-bw, -bd, 0.0)),
            self.bm.verts.new((bw, -bd, 0.0)),
            self.bm.verts.new((bw, bd, 0.0)),
            self.bm.verts.new((-bw, bd, 0.0)),
            self.bm.verts.new((-tw, -td, height)),
            self.bm.verts.new((tw, -td, height)),
            self.bm.verts.new((tw, td, height)),
            self.bm.verts.new((-tw, td, height)),
        ]
        self.bm.faces.new((v[0], v[3], v[2], v[1]))  # bottom
        self.bm.faces.new((v[4], v[5], v[6], v[7]))  # top
        self.bm.faces.new((v[0], v[1], v[5], v[4]))  # -Y
        self.bm.faces.new((v[1], v[2], v[6], v[5]))  # +X
        self.bm.faces.new((v[2], v[3], v[7], v[6]))  # +Y
        self.bm.faces.new((v[3], v[0], v[4], v[7]))  # -X
        self._transform_verts(v, location, (0, 0, 0))
        return self

    def finalize(self):
        bmesh.ops.recalc_face_normals(self.bm, faces=self.bm.faces)
        mesh = bpy.data.meshes.new(self.name)
        self.bm.to_mesh(mesh)
        self.bm.free()

        if self.smooth:
            for poly in mesh.polygons:
                poly.use_smooth = True

        obj = bpy.data.objects.new(self.name, mesh)
        bpy.context.collection.objects.link(obj)
        if self.material:
            obj.data.materials.append(self.material)
        return obj


# ===========================================================================
# 1. RESEARCH STATION (research_station.glb)
# Footprint: ~4.8m x 3.8m, centered at origin, ground z=0
# Front telemetry cabinet faces +Y in Blender (-> -Z in Three.js)
# ===========================================================================

def build_research_station():
    clear_scene()

    # PBR Materials
    mat_concrete = make_pbr_material("Mat_Concrete", (0.44, 0.45, 0.41), metallic=0.0, roughness=0.92)
    mat_concrete_dark = make_pbr_material("Mat_ConcreteDark", (0.28, 0.29, 0.26), metallic=0.0, roughness=0.95)
    mat_hazard_yellow = make_pbr_material("Mat_HazardYellow", (0.86, 0.62, 0.06), metallic=0.05, roughness=0.52)
    mat_hazard_black = make_pbr_material("Mat_HazardBlack", (0.06, 0.06, 0.07), metallic=0.1, roughness=0.58)
    mat_cabinet = make_pbr_material("Mat_CabinetSteel", (0.14, 0.21, 0.19), metallic=0.68, roughness=0.42)
    mat_steel = make_pbr_material("Mat_Steel", (0.42, 0.48, 0.47), metallic=0.86, roughness=0.30)
    mat_steel_dark = make_pbr_material("Mat_SteelDark", (0.12, 0.15, 0.15), metallic=0.78, roughness=0.45)
    mat_aluminum = make_pbr_material("Mat_Aluminum", (0.72, 0.76, 0.78), metallic=0.92, roughness=0.22)
    mat_chrome = make_pbr_material("Mat_Chrome", (0.86, 0.88, 0.90), metallic=0.96, roughness=0.12)
    mat_solar = make_pbr_material("Mat_Solar", (0.04, 0.14, 0.22), metallic=0.72, roughness=0.18, coat=0.75)
    mat_screen = make_pbr_material(
        "Mat_Screen", (0.92, 0.65, 0.20), metallic=0.05, roughness=0.22,
        emission=(0.95, 0.66, 0.20), emission_strength=2.4,
    )
    mat_beacon = make_pbr_material(
        "Mat_Beacon", (0.98, 0.72, 0.26), metallic=0.0, roughness=0.20,
        emission=(0.98, 0.68, 0.22), emission_strength=3.6,
    )
    mat_led_green = make_pbr_material(
        "Mat_LEDGreen", (0.18, 0.92, 0.42), metallic=0.0, roughness=0.25,
        emission=(0.18, 0.95, 0.45), emission_strength=2.8,
    )

    pad = MeshBuilder("ConcretePad", mat_concrete)
    pad_trim = MeshBuilder("ConcretePlinths", mat_concrete_dark)
    haz_y = MeshBuilder("HazardTrimYellow", mat_hazard_yellow)
    haz_b = MeshBuilder("HazardTrimBlack", mat_hazard_black)
    cab = MeshBuilder("TelemetryCabinet", mat_cabinet)
    steel = MeshBuilder("SteelStructure", mat_steel)
    steel_dark = MeshBuilder("SteelHardware", mat_steel_dark)
    alum = MeshBuilder("AluminumFrames", mat_aluminum)
    chrome = MeshBuilder("ChromeHardware", mat_chrome)
    solar = MeshBuilder("SolarCells", mat_solar)
    screen = MeshBuilder("TelemetryScreen", mat_screen)
    beacon = MeshBuilder("BeaconSphere", mat_beacon)
    leds = MeshBuilder("StatusLEDs", mat_led_green)

    # --- 1. Reinforced Concrete Pad (4.8m x 3.8m, z=0..0.24) ---
    pad.add_box((4.8, 3.8, 0.24), (0, 0, 0.12), bevel=0.045, bevel_segments=2)
    # Raised equipment plinths
    pad_trim.add_box((1.55, 1.05, 0.08), (-0.55, -0.15, 0.27), bevel=0.015)
    pad_trim.add_box((0.95, 0.95, 0.08), (0.95, -0.35, 0.27), bevel=0.015)
    pad_trim.add_box((1.15, 1.15, 0.06), (-1.55, -0.45, 0.26), bevel=0.015)

    # Corner anchor plates + hex bolts
    for cx in (-2.15, 2.15):
        for cy in (-1.65, 1.65):
            steel_dark.add_box((0.32, 0.32, 0.03), (cx, cy, 0.255), bevel=0.006)
            for bx in (-0.10, 0.10):
                for by in (-0.10, 0.10):
                    chrome.add_cylinder(0.022, 0.045, (cx + bx, cy + by, 0.285), segments=6)

    # Yellow-black hazard trim along front (+Y) and rear (-Y) edges
    seg_w = 0.28
    for i in range(15):
        x = -1.96 + i * seg_w
        target = haz_y if i % 2 == 0 else haz_b
        target.add_box((seg_w - 0.008, 0.09, 0.10), (x, 1.88, 0.20), bevel=0.008)
        target.add_box((seg_w - 0.008, 0.09, 0.10), (x, -1.88, 0.20), bevel=0.008)
    for i in range(11):
        y = -1.40 + i * seg_w
        target = haz_y if i % 2 == 0 else haz_b
        target.add_box((0.09, seg_w - 0.008, 0.10), (-2.38, y, 0.20), bevel=0.008)
        target.add_box((0.09, seg_w - 0.008, 0.10), (2.38, y, 0.20), bevel=0.008)

    # --- 2. Weatherproof Telemetry Cabinet (at x=-0.55, y=-0.15, facing +Y) ---
    cx, cy = -0.55, -0.15
    # Mounting skid feet
    for sx in (-0.52, 0.52):
        steel_dark.add_box((0.12, 0.78, 0.10), (cx + sx, cy, 0.35), bevel=0.01)
    # Main enclosure body
    cab.add_box((1.22, 0.76, 1.46), (cx, cy, 1.12), bevel=0.028, bevel_segments=2)
    # Overhanging sloped rain hood
    cab.add_box((1.30, 0.88, 0.07), (cx, cy + 0.04, 1.88), rotation=(-0.08, 0, 0), bevel=0.012)
    # Recessed front door frame on +Y face (y = cy + 0.38)
    fy = cy + 0.38
    steel_dark.add_box((1.06, 0.05, 1.30), (cx, fy + 0.01, 1.12), bevel=0.01)
    # Recessed screen bezel & glowing amber screen
    steel_dark.add_box((0.88, 0.06, 0.50), (cx - 0.04, fy + 0.03, 1.36), bevel=0.012)
    screen.add_box((0.78, 0.03, 0.40), (cx - 0.04, fy + 0.052, 1.36), bevel=0.005)
    # Status LEDs & tactile keypad buttons beside screen
    for i in range(3):
        leds.add_sphere(0.020, (cx + 0.43, fy + 0.055, 1.50 - i * 0.075), u_segments=10, v_segments=6)
    for row in range(2):
        for col in range(4):
            steel.add_box((0.055, 0.025, 0.045), (cx - 0.28 + col * 0.09, fy + 0.048, 1.01 - row * 0.075), bevel=0.005)
    # Door latch handle & side hinges
    chrome.add_box((0.04, 0.06, 0.18), (cx + 0.46, fy + 0.055, 1.06), bevel=0.008)
    for hz in (0.72, 1.52):
        chrome.add_cylinder(0.022, 0.12, (cx - 0.56, fy + 0.02, hz), segments=8)
    # Ventilation louvers (lower front & sides)
    for i in range(5):
        lz = 0.54 + i * 0.065
        steel.add_box((0.72, 0.035, 0.024), (cx - 0.04, fy + 0.042, lz), rotation=(0.45, 0, 0), bevel=0.003)
    for side in (-1, 1):
        for i in range(4):
            steel.add_box(
                (0.03, 0.44, 0.024),
                (cx + side * 0.62, cy, 0.65 + i * 0.065),
                rotation=(0, side * 0.45, 0),
                bevel=0.003,
            )

    # Armored cable conduits connecting cabinet -> mast and cabinet -> solar tripod
    # Conduit 1: Cabinet right side to mast base
    steel_dark.add_tube((cx + 0.58, cy - 0.10, 0.48), (cx + 0.72, cy - 0.10, 0.30), 0.032, segments=8)
    steel_dark.add_tube((cx + 0.72, cy - 0.10, 0.30), (0.70, -0.35, 0.30), 0.032, segments=8)
    steel_dark.add_tube((0.70, -0.35, 0.30), (0.92, -0.35, 0.55), 0.032, segments=8)
    # Conduit 2: Cabinet left side to solar tripod
    steel_dark.add_tube((cx - 0.58, cy - 0.12, 0.48), (cx - 0.72, cy - 0.12, 0.30), 0.028, segments=8)
    steel_dark.add_tube((cx - 0.72, cy - 0.12, 0.30), (-1.55, -0.45, 0.30), 0.028, segments=8)
    steel_dark.add_tube((-1.55, -0.45, 0.30), (-1.55, -0.45, 1.95), 0.024, segments=8)
    # Conduit clamps
    for px in (-1.20, 0.25, 0.55):
        chrome.add_box((0.06, 0.09, 0.06), (px, -0.25 if px > 0 else -0.35, 0.30), bevel=0.006)

    # --- 3. Tilted Solar Panel Array on Articulated Tripod (x=-1.55, y=-0.45) ---
    sx, sy = -1.55, -0.45
    # Central telescoping stanchion
    steel.add_cylinder(0.065, 1.78, (sx, sy, 1.18), segments=12)
    steel_dark.add_cylinder(0.14, 0.05, (sx, sy, 0.31), segments=12)
    # 3 tripod stabilizer legs
    for i in range(3):
        ang = math.radians(30 + i * 120)
        foot = (sx + math.cos(ang) * 0.48, sy + math.sin(ang) * 0.48, 0.30)
        collar = (sx + math.cos(ang) * 0.06, sy + math.sin(ang) * 0.06, 1.15)
        steel.add_tube(foot, collar, 0.032, segments=8)
        steel_dark.add_box((0.12, 0.12, 0.03), foot, bevel=0.005)
    # Articulated pivot yoke & tilt actuator strut
    steel_dark.add_box((0.36, 0.18, 0.14), (sx, sy, 2.05), bevel=0.012)
    chrome.add_cylinder(0.026, 0.44, (sx, sy, 2.12), rotation=(0, math.pi / 2, 0), segments=10)
    steel_dark.add_tube((sx, sy + 0.06, 1.48), (sx, sy + 0.48, 2.02), 0.024, segments=8)

    # Tilted Solar Panel Assembly (tilted 24 deg facing +Y)
    tilt = math.radians(-24.0)
    panel_center = Vector((sx, sy, 2.24))
    panel_rot = Euler((tilt, 0, 0), "XYZ")
    panel_mat = Matrix.Translation(panel_center) @ panel_rot.to_matrix().to_4x4()

    def panel_pt(lx, ly, lz):
        return panel_mat @ Vector((lx, ly, lz))

    # Outer aluminum frame & backing
    alum.add_box((2.38, 1.54, 0.065), panel_center, (tilt, 0, 0), bevel=0.012)
    steel_dark.add_box((0.38, 0.28, 0.08), panel_pt(0, -0.15, -0.06), (tilt, 0, 0), bevel=0.008)
    # Photovoltaic cell surface
    solar.add_box((2.26, 1.42, 0.024), panel_pt(0, 0, 0.028), (tilt, 0, 0), bevel=0.004)
    # Cell grid busbars (6x4 grid)
    for ix in range(-2, 3):
        alum.add_box((0.022, 1.42, 0.014), panel_pt(ix * 0.375, 0, 0.040), (tilt, 0, 0))
    for iy in (-0.355, 0.0, 0.355):
        alum.add_box((2.26, 0.020, 0.014), panel_pt(0, iy, 0.040), (tilt, 0, 0))

    # --- 4. 6.8m Lattice/Tubular Communications Mast (x=0.95, y=-0.35) ---
    mx, my = 0.95, -0.35
    mast_z0, mast_z1 = 0.31, 6.82
    # Heavy base plate + gusset ribs
    steel_dark.add_box((0.68, 0.68, 0.04), (mx, my, 0.32), bevel=0.008)
    for i in range(4):
        ang = i * (math.pi / 2) + math.pi / 4
        gx = mx + math.cos(ang) * 0.22
        gy = my + math.sin(ang) * 0.22
        steel_dark.add_box((0.22, 0.03, 0.24), (gx, gy, 0.44), rotation=(0, 0, ang), bevel=0.005)

    # 3-legged triangular lattice mast tapering slightly
    leg_r0, leg_r1 = 0.24, 0.11
    n_bays = 10
    bay_h = (mast_z1 - mast_z0) / n_bays
    leg_angles = [math.radians(90 + i * 120) for i in range(3)]

    def mast_leg_pt(idx, z):
        t = (z - mast_z0) / (mast_z1 - mast_z0)
        r = leg_r0 + (leg_r1 - leg_r0) * t
        ang = leg_angles[idx]
        return (mx + math.cos(ang) * r, my + math.sin(ang) * r, z)

    for i in range(3):
        steel.add_tube(mast_leg_pt(i, mast_z0), mast_leg_pt(i, mast_z1), 0.030, radius_top=0.022, segments=8)

    for b in range(n_bays):
        za = mast_z0 + b * bay_h
        zb = za + bay_h
        for i in range(3):
            ni = (i + 1) % 3
            p_a0, p_a1 = mast_leg_pt(i, za), mast_leg_pt(ni, za)
            p_b0, p_b1 = mast_leg_pt(i, zb), mast_leg_pt(ni, zb)
            steel.add_tube(p_b0, p_b1, 0.015, segments=6)
            if b % 2 == 0:
                steel.add_tube(p_a0, p_b1, 0.013, segments=6)
            else:
                steel.add_tube(p_a1, p_b0, 0.013, segments=6)

    # Central feeder mast tube at top
    steel.add_cylinder(0.042, 0.75, (mx, my, 6.60), segments=10)

    # Guy-wire brackets & tensioned guy wires anchored to concrete pad
    guy_anchors = [(2.10, -1.58, 0.28), (2.10, 1.55, 0.28), (-0.15, -1.58, 0.28)]
    for gz in (3.25, 5.45):
        steel_dark.add_cylinder(0.18 if gz < 4 else 0.14, 0.06, (mx, my, gz), segments=12)
        for ax, ay, az in guy_anchors:
            steel_dark.add_tube((mx, my, gz), (ax, ay, az), 0.008, segments=5)
            chrome.add_cylinder(0.018, 0.16, (ax, ay, az + 0.08), segments=6)

    # Parabolic microwave telemetry dish at z=4.75
    dish_pos = (mx + 0.26, my + 0.15, 4.75)
    steel_dark.add_tube((mx, my, 4.75), dish_pos, 0.026, segments=8)
    chrome.add_paraboloid_dish(
        radius=0.46, depth=0.15, thickness=0.025,
        location=dish_pos, rotation=(math.radians(-78), 0, math.radians(-30)),
        radial_segs=18, ring_segs=5,
    )
    steel_dark.add_cylinder(
        0.035, 0.28, (mx + 0.36, my + 0.32, 4.78),
        rotation=(math.radians(-78), 0, math.radians(-30)), segments=8,
    )

    # Directional Yagi antenna at z=5.75
    yagi_z = 5.75
    alum.add_tube((mx - 0.10, my, yagi_z), (mx + 1.05, my + 0.25, yagi_z), 0.018, segments=8)
    for k, frac in enumerate((0.15, 0.36, 0.56, 0.76, 0.94)):
        px = mx - 0.10 + 1.15 * frac
        py = my + 0.25 * frac
        elen = 0.68 - k * 0.085
        alum.add_tube(
            (px - 0.12 * elen, py + 0.48 * elen, yagi_z),
            (px + 0.12 * elen, py - 0.48 * elen, yagi_z),
            0.010, segments=6,
        )

    # Dual omnidirectional whip antennas at z=6.25
    for side in (-1, 1):
        bx = mx + side * 0.34
        steel_dark.add_tube((mx, my, 6.25), (bx, my, 6.25), 0.014, segments=6)
        alum.add_tube((bx, my, 6.15), (bx, my, 7.10), 0.011, radius_top=0.005, segments=6)

    # Top Beacon Sphere (z = 6.95)
    steel_dark.add_cylinder(0.085, 0.09, (mx, my, 6.82), segments=12)
    beacon.add_sphere(0.15, (mx, my, 6.98), u_segments=16, v_segments=12)
    steel_dark.add_arc_ring(0.19, 0.009, (mx, my, 6.98), arc_steps=16, rotation=(math.pi / 2, 0, 0))
    steel_dark.add_arc_ring(0.19, 0.009, (mx, my, 6.98), arc_steps=16, rotation=(math.pi / 2, 0, math.pi / 2))

    for b in (pad, pad_trim, haz_y, haz_b, cab, steel, steel_dark, alum, chrome, solar, screen, beacon, leds):
        b.finalize()

    out_path = os.path.join(OUT_DIR, "research_station.glb")
    return export_glb(out_path)


# ===========================================================================
# 2. RANGER CABIN (ranger_cabin.glb)
# Footprint: ~11.5m x 9.0m, front porch facing +Y (-> -Z in Three.js), z >= 0
# ===========================================================================

def build_ranger_cabin():
    clear_scene()
    rng = random.Random(42)

    # PBR Materials
    mat_stone = make_pbr_material("Mat_Stone", (0.40, 0.39, 0.36), metallic=0.0, roughness=0.92)
    mat_stone_dark = make_pbr_material("Mat_StoneDark", (0.26, 0.25, 0.23), metallic=0.0, roughness=0.95)
    mat_log = make_pbr_material("Mat_TimberLog", (0.36, 0.23, 0.13), metallic=0.0, roughness=0.84)
    mat_log_alt = make_pbr_material("Mat_TimberLogWarm", (0.43, 0.28, 0.16), metallic=0.0, roughness=0.82)
    mat_wood_dark = make_pbr_material("Mat_WoodDark", (0.16, 0.11, 0.07), metallic=0.0, roughness=0.88)
    mat_plank = make_pbr_material("Mat_DeckPlank", (0.46, 0.35, 0.22), metallic=0.0, roughness=0.80)
    mat_roof = make_pbr_material("Mat_RoofMetal", (0.14, 0.23, 0.19), metallic=0.62, roughness=0.44)
    mat_window = make_pbr_material(
        "Mat_Window", (1.0, 0.80, 0.45), metallic=0.0, roughness=0.22,
        emission=(1.0, 0.72, 0.32), emission_strength=2.3,
    )
    mat_brass = make_pbr_material("Mat_Brass", (0.78, 0.62, 0.26), metallic=0.90, roughness=0.26)
    mat_iron = make_pbr_material("Mat_IronDark", (0.12, 0.13, 0.13), metallic=0.82, roughness=0.46)

    stone = MeshBuilder("StoneFoundationChimney", mat_stone)
    stone_d = MeshBuilder("StoneAccentBlocks", mat_stone_dark)
    logs_a = MeshBuilder("TimberLogsPrimary", mat_log)
    logs_b = MeshBuilder("TimberLogsWarm", mat_log_alt)
    wood_d = MeshBuilder("WoodTrimDoor", mat_wood_dark)
    planks = MeshBuilder("PorchDeckPlanks", mat_plank)
    roof = MeshBuilder("CorrugatedRoof", mat_roof)
    windows = MeshBuilder("GlowingWindows", mat_window)
    brass = MeshBuilder("BrassHardware", mat_brass)
    iron = MeshBuilder("IronFixtures", mat_iron)

    # Layout coordinates (Total footprint ~11.5m X by ~9.2m Y, porch faces +Y):
    # Main cabin walls: X in [-4.8, 4.8] (9.6m), Y in [-3.8, 2.4] (6.2m) -> center Y = -0.7
    # Porch deck: X in [-5.2, 5.2] (10.4m), Y in [2.4, 4.9] (2.5m)
    cab_y0, cab_y1 = -3.8, 2.4
    cab_ymid = (cab_y0 + cab_y1) * 0.5
    cab_half_x = 4.8
    deck_z = 0.65

    # --- 1. Stone Masonry Foundation (z = 0 .. 0.65) ---
    stone.add_box((10.4, 6.8, deck_z), (0, cab_ymid, deck_z * 0.5), bevel=0.03)
    # Stone piers supporting the front porch corners & midpoint
    for px in (-4.9, -1.7, 1.7, 4.9):
        stone.add_box((0.58, 0.58, deck_z - 0.06), (px, 4.60, (deck_z - 0.06) * 0.5), bevel=0.025)
    # Coursed protruding masonry stones around foundation perimeter
    for row in range(3):
        rz = 0.11 + row * 0.21
        offset = 0.30 if row % 2 else 0.0
        for sx in range(-9, 10):
            x = sx * 0.52 + offset
            if abs(x) < 4.95:
                w = rng.uniform(0.42, 0.50)
                h = rng.uniform(0.16, 0.19)
                target = stone if (sx + row) % 3 != 0 else stone_d
                target.add_box((w, 0.12, h), (x, cab_y0 - 0.32, rz), bevel=0.018)
                target.add_box((w, 0.12, h), (x, cab_y1 + 0.32, rz), bevel=0.018)
        for sy in range(-6, 7):
            y = cab_ymid + sy * 0.52 + offset
            if cab_y0 - 0.1 < y < cab_y1 + 0.1:
                w = rng.uniform(0.42, 0.50)
                h = rng.uniform(0.16, 0.19)
                target = stone if (sy + row) % 3 != 0 else stone_d
                target.add_box((0.12, w, h), (-5.22, y, rz), bevel=0.018)
                target.add_box((0.12, w, h), (5.22, y, rz), bevel=0.018)

    # --- 2. Tall Rustic Stone Chimney Stack (back-right, x=2.8, y=-1.3 -> matches smoke!) ---
    chx, chy = 2.8, -1.3
    # Lower hearth base & tapered flue rising to z=7.95
    stone.add_box((1.55, 1.45, 3.2), (chx, chy, 1.60), bevel=0.04)
    stone.add_box((1.28, 1.24, 2.5), (chx, chy, 4.35), bevel=0.04)
    stone.add_box((1.12, 1.12, 2.45), (chx, chy, 6.72), bevel=0.035)
    # Stone cap & dark flue liner collar
    stone_d.add_box((1.38, 1.38, 0.18), (chx, chy, 7.98), bevel=0.025)
    iron.add_box((0.72, 0.72, 0.22), (chx, chy, 8.15), bevel=0.01)
    # Protruding rustic cobble stones on visible upper chimney faces
    for iz in range(10):
        cz = 4.95 + iz * 0.29
        for side in (-1, 1):
            for k in (-0.30, 0.28):
                ox = k + (0.08 if iz % 2 else -0.06)
                target = stone if (iz + int(side > 0)) % 2 == 0 else stone_d
                target.add_box((0.44, 0.10, 0.22), (chx + ox, chy + side * 0.58, cz), bevel=0.018)
                target.add_box((0.10, 0.44, 0.22), (chx + side * 0.58, chy + ox, cz), bevel=0.018)

    # --- 3. Interlocking Notched Round Timber Log Walls (z = 0.65 .. 4.55) ---
    # Inner dark backing shell so no light leaks between log seams
    wood_d.add_box((9.25, 5.95, 3.85), (0, cab_ymid, deck_z + 1.92))

    log_r = 0.175
    course_h = 0.31
    n_courses = 13
    overhang = 0.46  # saddle-notch corner projection

    def add_log_x(x0, x1, y, z, idx):
        if x1 - x0 < 0.15:
            return
        builder = logs_a if idx % 2 == 0 else logs_b
        builder.add_cylinder(
            log_r, x1 - x0, ((x0 + x1) * 0.5, y, z),
            rotation=(0, math.pi / 2, 0), segments=10, bevel=0.02,
        )

    def add_log_y(y0, y1, x, z, idx):
        if y1 - y0 < 0.15:
            return
        builder = logs_b if idx % 2 == 0 else logs_a
        builder.add_cylinder(
            log_r, y1 - y0, (x, (y0 + y1) * 0.5, z),
            rotation=(math.pi / 2, 0, 0), segments=10, bevel=0.02,
        )

    # Openings:
    # Front (+Y) door: x in [-0.75, 0.95], z in [0.65, 3.35]
    # Front (+Y) windows: x in [-3.75, -1.95] and [1.95, 3.75], z in [1.75, 3.45]
    # Side (-X, +X) windows: y in [-1.6, 0.2], z in [1.75, 3.45]
    for i in range(n_courses):
        z_x = deck_z + 0.16 + i * course_h
        z_y = z_x + course_h * 0.5  # half-course saddle-notch interlock

        # Back wall (-Y): full length
        add_log_x(-cab_half_x - overhang, cab_half_x + overhang, cab_y0, z_x, i)

        # Front wall (+Y): split around door & 2 front windows
        in_door = z_x < 3.40
        in_win = 1.75 <= z_x <= 3.45
        cuts = []
        if in_win:
            cuts.append((-3.75, -1.95))
        if in_door:
            cuts.append((-0.75, 0.95))
        if in_win:
            cuts.append((1.95, 3.75))
        cuts.sort()
        cursor = -cab_half_x - overhang
        for c0, c1 in cuts:
            add_log_x(cursor, c0, cab_y1, z_x, i)
            cursor = c1
        add_log_x(cursor, cab_half_x + overhang, cab_y1, z_x, i)

        # Side walls (-X and +X): split around side windows
        if i < n_courses - 1:
            in_swin = 1.75 <= z_y <= 3.45
            for side_x in (-cab_half_x, cab_half_x):
                if in_swin:
                    add_log_y(cab_y0 - overhang, -1.60, side_x, z_y, i)
                    add_log_y(0.20, cab_y1 + overhang, side_x, z_y, i)
                else:
                    add_log_y(cab_y0 - overhang, cab_y1 + overhang, side_x, z_y, i)

    # Gable triangle logs on front (+Y) and rear (-Y) walls (roof ridge runs along Y)
    roof_eave_z = deck_z + n_courses * course_h
    roof_peak_z = roof_eave_z + 2.65
    n_gable = 8
    for g in range(n_gable):
        gz = roof_eave_z + 0.16 + g * 0.30
        frac = max(0.0, 1.0 - (gz - roof_eave_z) / (roof_peak_z - roof_eave_z))
        half_span = cab_half_x * frac
        if half_span > 0.35:
            add_log_x(-half_span, half_span, cab_y0, gz, g)
            add_log_x(-half_span, half_span, cab_y1, gz, g)

    # --- 4. Overhanging Pitched Corrugated Metal Roof with Exposed Rafters ---
    # Ridge runs along Y from y = cab_y0 - 0.75 to y = cab_y1 + 0.75 (length 7.7m)
    roof_len_y = (cab_y1 - cab_y0) + 1.50
    slope_run = cab_half_x + 0.95  # 5.75m horizontal run from ridge to eave
    slope_rise = roof_peak_z - roof_eave_z + 0.35  # 3.0m rise
    slope_len = math.hypot(slope_run, slope_rise)
    slope_ang = math.atan2(slope_rise, slope_run)

    # Exposed timber ridge beam & purlins
    wood_d.add_box((0.26, roof_len_y + 0.30, 0.32), (0, cab_ymid, roof_peak_z - 0.12), bevel=0.02)
    # Exposed timber rafters along Y
    for ry_i in range(9):
        ry = (cab_y0 - 0.55) + ry_i * ((roof_len_y - 0.40) / 8)
        for side in (-1, 1):
            rx = side * (slope_run * 0.5)
            rz = roof_peak_z - slope_rise * 0.5 - 0.12
            wood_d.add_box(
                (slope_len + 0.15, 0.14, 0.20),
                (rx, ry, rz),
                rotation=(0, side * slope_ang, 0),
                bevel=0.012,
            )

    # Corrugated metal roof deck + standing/corrugated ribs
    for side in (-1, 1):
        rx = side * (slope_run * 0.5)
        rz = roof_peak_z - slope_rise * 0.5 + 0.04
        roof.add_box(
            (slope_len + 0.25, roof_len_y, 0.10),
            (rx, cab_ymid, rz),
            rotation=(0, side * slope_ang, 0),
            bevel=0.015,
        )
        # Parallel corrugation ribs running down the slope
        n_ribs = 18
        for ri in range(n_ribs):
            rib_y = (cab_y0 - 0.65) + ri * ((roof_len_y - 0.20) / (n_ribs - 1))
            roof.add_box(
                (slope_len + 0.22, 0.065, 0.045),
                (rx, rib_y, rz + 0.065),
                rotation=(0, side * slope_ang, 0),
                bevel=0.008,
            )
    # Folded metal ridge cap
    roof.add_box((0.42, roof_len_y + 0.08, 0.12), (0, cab_ymid, roof_peak_z + 0.12), bevel=0.025)

    # --- 5. Covered Front Porch (facing +Y, y = 2.4 .. 4.95) ---
    porch_y0, porch_y1 = cab_y1, 4.95
    porch_ymid = (porch_y0 + porch_y1) * 0.5
    porch_w = 10.4
    # Porch structural rim joists
    wood_d.add_box((porch_w, 0.18, 0.22), (0, porch_y1 - 0.09, deck_z - 0.13), bevel=0.015)
    for side_x in (-5.11, 5.11):
        wood_d.add_box((0.18, porch_y1 - porch_y0, 0.22), (side_x, porch_ymid, deck_z - 0.13), bevel=0.015)

    # Individual timber deck planks
    n_planks = 12
    plank_d = (porch_y1 - porch_y0) / n_planks
    for pi in range(n_planks):
        py = porch_y0 + (pi + 0.5) * plank_d
        planks.add_box((porch_w, plank_d - 0.025, 0.065), (0, py, deck_z + 0.02), bevel=0.008)

    # Entry steps leading down from porch to ground (z=0) at x in [-1.0, 1.2]
    for st in range(3):
        sz = deck_z - (st + 1) * (deck_z / 3.0) + 0.04
        sy = porch_y1 + 0.18 + st * 0.30
        planks.add_box((2.20, 0.28, 0.07), (0.10, sy, sz), bevel=0.008)
    for sx in (-0.95, 1.15):
        wood_d.add_tube((sx, porch_y1, deck_z - 0.05), (sx, porch_y1 + 0.95, 0.04), 0.06, segments=6)

    # Turned porch posts & knee braces
    post_xs = (-4.90, -1.25, 1.45, 4.90)
    porch_beam_z = 3.72
    for px in post_xs:
        # Chamfered base plinth
        wood_d.add_box((0.26, 0.26, 0.20), (px, porch_y1 - 0.20, deck_z + 0.14), bevel=0.015)
        # Main turned timber post
        logs_b.add_cylinder(0.115, porch_beam_z - deck_z - 0.20, (px, porch_y1 - 0.20, (deck_z + 0.20 + porch_beam_z) * 0.5), segments=12)
        # Decorative upper collar
        wood_d.add_cylinder(0.14, 0.14, (px, porch_y1 - 0.20, porch_beam_z - 0.18), segments=12)
        # Diagonal knee braces to porch header beam
        for bx in (-1, 1):
            if (px < -4.5 and bx < 0) or (px > 4.5 and bx > 0):
                continue
            wood_d.add_tube(
                (px, porch_y1 - 0.20, porch_beam_z - 0.62),
                (px + bx * 0.55, porch_y1 - 0.20, porch_beam_z - 0.04),
                0.05, segments=6,
            )

    # Porch header beam & shed roof
    wood_d.add_box((porch_w + 0.2, 0.22, 0.26), (0, porch_y1 - 0.20, porch_beam_z), bevel=0.015)
    porch_roof_ang = math.radians(-13.0)
    porch_roof_d = (porch_y1 - porch_y0) + 0.75
    porch_roof_z = porch_beam_z + 0.42
    roof.add_box(
        (porch_w + 0.70, porch_roof_d, 0.09),
        (0, porch_ymid + 0.20, porch_roof_z),
        rotation=(porch_roof_ang, 0, 0),
        bevel=0.015,
    )
    for ri in range(22):
        rx = -5.35 + ri * (10.70 / 21)
        roof.add_box(
            (0.06, porch_roof_d - 0.05, 0.04),
            (rx, porch_ymid + 0.20, porch_roof_z + 0.055),
            rotation=(porch_roof_ang, 0, 0),
            bevel=0.006,
        )

    # Porch railings (left section, right section, and both sides)
    rail_top_z = deck_z + 0.98
    rail_bot_z = deck_z + 0.18
    for x0, x1 in ((-4.90, -1.25), (1.45, 4.90)):
        rlen = x1 - x0
        rmid = (x0 + x1) * 0.5
        wood_d.add_box((rlen, 0.11, 0.08), (rmid, porch_y1 - 0.20, rail_top_z), bevel=0.01)
        wood_d.add_box((rlen, 0.09, 0.07), (rmid, porch_y1 - 0.20, rail_bot_z), bevel=0.008)
        n_bal = int(rlen / 0.26)
        for bi in range(1, n_bal):
            bx = x0 + bi * (rlen / n_bal)
            planks.add_box((0.055, 0.055, rail_top_z - rail_bot_z), (bx, porch_y1 - 0.20, (rail_top_z + rail_bot_z) * 0.5), bevel=0.006)
    for sx in (-4.90, 4.90):
        slen = porch_y1 - 0.20 - cab_y1
        smid = (porch_y1 - 0.20 + cab_y1) * 0.5
        wood_d.add_box((0.11, slen, 0.08), (sx, smid, rail_top_z), bevel=0.01)
        wood_d.add_box((0.09, slen, 0.07), (sx, smid, rail_bot_z), bevel=0.008)
        n_bal = 8
        for bi in range(1, n_bal):
            by = cab_y1 + bi * (slen / n_bal)
            planks.add_box((0.055, 0.055, rail_top_z - rail_bot_z), (sx, by, (rail_top_z + rail_bot_z) * 0.5), bevel=0.006)

    # --- 6. Paneled Wooden Door with Metal Handle (front wall at x=0.10, y=cab_y1) ---
    dx = 0.10
    dy = cab_y1 + 0.12
    # Heavy casing frame
    wood_d.add_box((1.92, 0.24, 0.18), (dx, dy, 3.44), bevel=0.015)
    for sx in (-0.88, 0.88):
        wood_d.add_box((0.18, 0.24, 2.82), (dx + sx, dy, 2.06), bevel=0.015)
    # Door slab + recessed decorative panels
    logs_a.add_box((1.58, 0.12, 2.66), (dx, dy, 2.02), bevel=0.012)
    for pz in (1.35, 2.62):
        for px in (-0.36, 0.36):
            wood_d.add_box((0.52, 0.04, 0.88), (dx + px, dy + 0.065, pz), bevel=0.008)
    # Brass lever handle & keyhole escutcheon + iron strap hinges
    brass.add_box((0.07, 0.03, 0.24), (dx + 0.60, dy + 0.08, 1.92), bevel=0.006)
    brass.add_sphere(0.055, (dx + 0.60, dy + 0.13, 1.92), u_segments=10, v_segments=8)
    for hz in (1.15, 2.80):
        iron.add_box((0.36, 0.03, 0.065), (dx - 0.58, dy + 0.075, hz), bevel=0.005)

    # --- 7. Glowing Warm Mullioned Windows ---
    def add_window(wx, wy, wz, width, height, facing="Y"):
        if facing in ("Y", "-Y"):
            s = 1.0 if facing == "Y" else -1.0
            # Glowing glass pane
            windows.add_box((width - 0.14, 0.08, height - 0.14), (wx, wy + s * 0.08, wz))
            # Outer casing frame
            wood_d.add_box((width + 0.22, 0.24, 0.14), (wx, wy + s * 0.12, wz + height * 0.5 + 0.04), bevel=0.012)
            wood_d.add_box((width + 0.36, 0.34, 0.14), (wx, wy + s * 0.16, wz - height * 0.5 - 0.04), bevel=0.014)
            for sx in (-1, 1):
                wood_d.add_box((0.14, 0.24, height + 0.10), (wx + sx * (width * 0.5 + 0.04), wy + s * 0.12, wz), bevel=0.012)
            # Cross mullions
            wood_d.add_box((0.08, 0.14, height - 0.06), (wx, wy + s * 0.13, wz), bevel=0.006)
            wood_d.add_box((width - 0.06, 0.14, 0.08), (wx, wy + s * 0.13, wz), bevel=0.006)
        else:
            s = 1.0 if facing == "X" else -1.0
            windows.add_box((0.08, width - 0.14, height - 0.14), (wx + s * 0.08, wy, wz))
            wood_d.add_box((0.24, width + 0.22, 0.14), (wx + s * 0.12, wy, wz + height * 0.5 + 0.04), bevel=0.012)
            wood_d.add_box((0.34, width + 0.36, 0.14), (wx + s * 0.16, wy, wz - height * 0.5 - 0.04), bevel=0.014)
            for sy in (-1, 1):
                wood_d.add_box((0.24, 0.14, height + 0.10), (wx + s * 0.12, wy + sy * (width * 0.5 + 0.04), wz), bevel=0.012)
            wood_d.add_box((0.14, 0.08, height - 0.06), (wx + s * 0.13, wy, wz), bevel=0.006)
            wood_d.add_box((0.14, width - 0.06, 0.08), (wx + s * 0.13, wy, wz), bevel=0.006)

    # 2 front windows flanking the door
    add_window(-2.85, cab_y1, 2.60, 1.80, 1.68, facing="Y")
    add_window(2.85, cab_y1, 2.60, 1.80, 1.68, facing="Y")
    # Side windows
    add_window(-cab_half_x, -0.70, 2.60, 1.80, 1.68, facing="-X")
    add_window(cab_half_x, -0.70, 2.60, 1.80, 1.68, facing="X")
    # Gable loft window on front +Y
    add_window(0.0, cab_y1, roof_eave_z + 1.10, 1.10, 0.95, facing="Y")

    # Hanging porch lantern
    iron.add_cylinder(0.025, 0.45, (0.10, porch_y1 - 0.75, porch_beam_z - 0.18), segments=8)
    iron.add_cylinder(0.18, 0.08, (0.10, porch_y1 - 0.75, porch_beam_z - 0.40), radius_top=0.06, segments=8)
    windows.add_cylinder(0.11, 0.22, (0.10, porch_y1 - 0.75, porch_beam_z - 0.54), segments=8)

    for b in (stone, stone_d, logs_a, logs_b, wood_d, planks, roof, windows, brass, iron):
        b.finalize()

    out_path = os.path.join(OUT_DIR, "ranger_cabin.glb")
    return export_glb(out_path)


# ===========================================================================
# 3. WATCHTOWER (watchtower.glb)
# 17m pine forest fire lookout tower, catwalk at z=16.5m, ground z=0
# ===========================================================================

def build_watchtower():
    clear_scene()

    # PBR Materials
    mat_concrete = make_pbr_material("Mat_Concrete", (0.46, 0.47, 0.43), metallic=0.0, roughness=0.92)
    mat_timber_dark = make_pbr_material("Mat_TimberDark", (0.20, 0.14, 0.09), metallic=0.0, roughness=0.88)
    mat_timber_light = make_pbr_material("Mat_TimberLight", (0.44, 0.33, 0.21), metallic=0.0, roughness=0.82)
    mat_cabin_wood = make_pbr_material("Mat_CabinWood", (0.34, 0.23, 0.14), metallic=0.0, roughness=0.84)
    mat_roof = make_pbr_material("Mat_RoofMetal", (0.15, 0.24, 0.20), metallic=0.60, roughness=0.45)
    mat_steel = make_pbr_material("Mat_Steel", (0.46, 0.51, 0.50), metallic=0.85, roughness=0.32)
    mat_steel_dark = make_pbr_material("Mat_SteelDark", (0.14, 0.16, 0.16), metallic=0.78, roughness=0.44)
    mat_chrome = make_pbr_material("Mat_Chrome", (0.85, 0.87, 0.89), metallic=0.95, roughness=0.14)
    mat_glass = make_pbr_material(
        "Mat_Glass", (0.58, 0.78, 0.76), metallic=0.12, roughness=0.08, coat=0.90, alpha=0.52,
    )
    mat_brass = make_pbr_material("Mat_Brass", (0.76, 0.60, 0.25), metallic=0.88, roughness=0.28)

    conc = MeshBuilder("ConcreteFootings", mat_concrete)
    t_dark = MeshBuilder("HeavyTimberStilts", mat_timber_dark)
    t_light = MeshBuilder("TimberBracingCatwalk", mat_timber_light)
    t_cabin = MeshBuilder("LookoutCabinWalls", mat_cabin_wood)
    roof = MeshBuilder("HipRoof", mat_roof)
    steel = MeshBuilder("SteelLadderAndMast", mat_steel)
    steel_d = MeshBuilder("SteelBracketsAndDesk", mat_steel_dark)
    chrome = MeshBuilder("AnemometerChrome", mat_chrome)
    glass = MeshBuilder("LookoutGlass", mat_glass)
    brass = MeshBuilder("FireFinderBrass", mat_brass)

    catwalk_z = 16.50
    base_half = 2.75
    top_half = 2.05

    def leg_xy(sx, sy, z):
        t = max(0.0, min(1.0, (z - 0.70) / (catwalk_z - 0.70)))
        h = base_half + (top_half - base_half) * t
        return (sx * h, sy * h)

    # --- 1. Concrete Footing Piers (z = 0 .. 0.85) ---
    for sx in (-1, 1):
        for sy in (-1, 1):
            bx, by = sx * base_half, sy * base_half
            conc.add_pyramid_frustum(1.05, 1.05, 0.68, 0.68, 0.80, (bx, by, 0.0))
            steel_d.add_box((0.56, 0.56, 0.08), (bx, by, 0.82), bevel=0.01)

    # --- 2. Tapered Heavy Timber Stilts & 5 Tiers of X-Bracing ---
    for sx in (-1, 1):
        for sy in (-1, 1):
            p0 = (*leg_xy(sx, sy, 0.75), 0.75)
            p1 = (*leg_xy(sx, sy, catwalk_z), catwalk_z)
            t_dark.add_tube(p0, p1, 0.25, radius_top=0.17, segments=8)

    n_tiers = 5
    z_start = 1.00
    tier_h = (catwalk_z - 0.35 - z_start) / n_tiers
    corners = [(-1, -1), (1, -1), (1, 1), (-1, 1)]

    for ti in range(n_tiers):
        za = z_start + ti * tier_h
        zb = za + tier_h
        for ci in range(4):
            sx0, sy0 = corners[ci]
            sx1, sy1 = corners[(ci + 1) % 4]
            pa0 = (*leg_xy(sx0, sy0, za), za)
            pa1 = (*leg_xy(sx1, sy1, za), za)
            pb0 = (*leg_xy(sx0, sy0, zb), zb)
            pb1 = (*leg_xy(sx1, sy1, zb), zb)
            # Horizontal girt beam at top of tier (and bottom of tier 0)
            t_light.add_tube(pb0, pb1, 0.095, segments=6)
            if ti == 0:
                t_light.add_tube(pa0, pa1, 0.095, segments=6)
            # Diagonal X-bracing struts
            t_light.add_tube(pa0, pb1, 0.08, segments=6)
            t_light.add_tube(pa1, pb0, 0.08, segments=6)
            # Central gusset plate at X intersection
            mid = ((pa0[0] + pb1[0]) * 0.5, (pa0[1] + pb1[1]) * 0.5, (za + zb) * 0.5)
            steel_d.add_box((0.26, 0.26, 0.26), mid, bevel=0.015)

    # Diagonal knee braces supporting the cantilevered catwalk deck
    for sx in (-1, 1):
        for sy in (-1, 1):
            p_low = (*leg_xy(sx, sy, catwalk_z - 1.65), catwalk_z - 1.65)
            t_dark.add_tube(p_low, (sx * 3.15, sy * 2.05, catwalk_z - 0.15), 0.10, segments=6)
            t_dark.add_tube(p_low, (sx * 2.05, sy * 3.15, catwalk_z - 0.15), 0.10, segments=6)

    # --- 3. Exterior Steel Ladder with Safety Cage Rings (on +Y side, x = -2.35) ---
    lad_x = -2.35
    lad_y = 2.85  # Clear of tapered tower base & meets catwalk outer edge cleanly
    # Base concrete pad for ladder
    conc.add_box((0.95, 0.55, 0.16), (lad_x, lad_y, 0.08), bevel=0.02)
    # Twin vertical side rails (z=0.10 to catwalk_z + 1.05 grab rails)
    for rx in (-0.28, 0.28):
        steel.add_cylinder(0.030, catwalk_z + 0.95, (lad_x + rx, lad_y, (catwalk_z + 1.15) * 0.5), segments=8)
    # Ladder rungs every 0.40m
    rz = 0.45
    while rz < catwalk_z + 0.10:
        steel.add_cylinder(0.016, 0.56, (lad_x, lad_y, rz), rotation=(0, math.pi / 2, 0), segments=6)
        rz += 0.40
    # Standoff tie-brackets to tower legs/girts
    for bz in (2.5, 5.5, 8.5, 11.5, 14.5, 16.3):
        tx, ty = leg_xy(-1, 1, bz)
        steel_d.add_tube((lad_x - 0.28, lad_y, bz), (tx, ty, bz), 0.024, segments=6)
        steel_d.add_tube((lad_x + 0.28, lad_y, bz), (tx + 0.55, ty, bz), 0.024, segments=6)
    # Safety cage hoops (from z=2.6m to catwalk_z + 0.95m)
    cage_r = 0.44
    cage_cy = lad_y + 0.36
    hz = 2.60
    hoop_zs = []
    while hz <= catwalk_z + 0.95:
        hoop_zs.append(hz)
        steel.add_arc_ring(
            cage_r, 0.018, (lad_x, cage_cy, hz),
            start_angle=math.radians(-40), end_angle=math.radians(220),
            arc_steps=12, tube_segments=6,
        )
        hz += 1.35
    # 5 vertical flat-bar cage straps connecting all hoops
    for ang_deg in (-20, 35, 90, 145, 200):
        ang = math.radians(ang_deg)
        sx = lad_x + math.cos(ang) * cage_r
        sy = cage_cy + math.sin(ang) * cage_r
        steel.add_tube((sx, sy, hoop_zs[0]), (sx, sy, hoop_zs[-1]), 0.014, segments=5)

    # --- 4. Wrap-Around Observation Catwalk at z = 16.50m ---
    deck_w = 6.90
    # Main timber floor joists & rim beams
    t_dark.add_box((deck_w, deck_w, 0.24), (0, 0, catwalk_z - 0.14), bevel=0.02)
    # Catwalk deck planks
    n_deck = 18
    plank_w = deck_w / n_deck
    for pi in range(n_deck):
        px = -deck_w * 0.5 + (pi + 0.5) * plank_w
        t_light.add_box((plank_w - 0.025, deck_w, 0.07), (px, 0, catwalk_z + 0.02), bevel=0.008)

    # Wrap-around wooden railings (height 1.15m above catwalk)
    rail_edge = deck_w * 0.5 - 0.12
    r_top = catwalk_z + 1.15
    r_mid = catwalk_z + 0.62
    r_bot = catwalk_z + 0.14
    # Posts along all 4 sides
    for side in (-1, 1):
        for p in (-rail_edge, -rail_edge * 0.35, rail_edge * 0.35, rail_edge):
            t_dark.add_box((0.12, 0.12, 1.22), (p, side * rail_edge, catwalk_z + 0.61), bevel=0.01)
            if abs(p) < rail_edge - 0.1:
                t_dark.add_box((0.12, 0.12, 1.22), (side * rail_edge, p, catwalk_z + 0.61), bevel=0.01)
    # Continuous rails on -Y, -X, +X sides
    for rz_h in (r_top, r_mid, r_bot):
        t_light.add_box((deck_w - 0.16, 0.09, 0.075), (0, -rail_edge, rz_h), bevel=0.008)
        t_light.add_box((0.09, deck_w - 0.16, 0.075), (-rail_edge, 0, rz_h), bevel=0.008)
        t_light.add_box((0.09, deck_w - 0.16, 0.075), (rail_edge, 0, rz_h), bevel=0.008)
        # +Y side split around ladder entry gap (x in [-2.80, -1.90])
        t_light.add_box((0.55, 0.09, 0.075), (-3.10, rail_edge, rz_h), bevel=0.008)
        t_light.add_box((5.25, 0.09, 0.075), (0.72, rail_edge, rz_h), bevel=0.008)

    # --- 5. Panoramic Glass-Walled Lookout Cabin (4.8m x 4.8m, z = 16.55 .. 19.85) ---
    cab_w = 4.75
    cab_h = cab_w * 0.5
    wain_h = 1.05
    win_z0 = catwalk_z + 0.05 + wain_h  # 17.60
    win_z1 = win_z0 + 1.80              # 19.40
    top_z = win_z1 + 0.42               # 19.82

    # Lower timber wainscoting walls
    for side in (-1, 1):
        t_cabin.add_box((cab_w, 0.18, wain_h), (0, side * cab_h, catwalk_z + 0.05 + wain_h * 0.5), bevel=0.015)
        t_cabin.add_box((0.18, cab_w, wain_h), (side * cab_h, 0, catwalk_z + 0.05 + wain_h * 0.5), bevel=0.015)
        # Window sill trim
        t_dark.add_box((cab_w + 0.16, 0.26, 0.09), (0, side * cab_h, win_z0), bevel=0.01)
        t_dark.add_box((0.26, cab_w + 0.16, 0.09), (side * cab_h, 0, win_z0), bevel=0.01)
        # Upper frieze header
        t_cabin.add_box((cab_w + 0.10, 0.22, 0.42), (0, side * cab_h, win_z1 + 0.21), bevel=0.015)
        t_cabin.add_box((0.22, cab_w + 0.10, 0.42), (side * cab_h, 0, win_z1 + 0.21), bevel=0.015)

    # Corner structural posts & intermediate window mullions
    for sx in (-1, 1):
        for sy in (-1, 1):
            t_dark.add_box((0.22, 0.22, top_z - catwalk_z), (sx * cab_h, sy * cab_h, (catwalk_z + top_z) * 0.5), bevel=0.015)
    for m in (-0.82, 0.82):
        for side in (-1, 1):
            t_dark.add_box((0.09, 0.14, win_z1 - win_z0), (m, side * cab_h, (win_z0 + win_z1) * 0.5), bevel=0.008)
            t_dark.add_box((0.14, 0.09, win_z1 - win_z0), (side * cab_h, m, (win_z0 + win_z1) * 0.5), bevel=0.008)

    # Panoramic Glass Panes (360-degree)
    win_mid_z = (win_z0 + win_z1) * 0.5
    win_h = win_z1 - win_z0 - 0.04
    for side in (-1, 1):
        glass.add_box((cab_w - 0.26, 0.05, win_h), (0, side * cab_h, win_mid_z))
        glass.add_box((0.05, cab_w - 0.26, win_h), (side * cab_h, 0, win_mid_z))

    # Interior Furnishings (visible through Mat_Glass)
    # Central Osborne fire-finder map pedestal desk
    t_light.add_box((1.05, 1.05, 0.92), (0, 0, catwalk_z + 0.51), bevel=0.02)
    t_dark.add_box((1.22, 1.22, 0.07), (0, 0, catwalk_z + 1.00), bevel=0.012)
    brass.add_cylinder(0.40, 0.06, (0, 0, catwalk_z + 1.06), segments=16)
    brass.add_cylinder(0.03, 0.30, (0, 0, catwalk_z + 1.20), segments=8)
    # Side telemetry desk & radio unit
    t_light.add_box((1.65, 0.72, 0.07), (0, -1.75, catwalk_z + 0.82), bevel=0.01)
    for lx in (-0.72, 0.72):
        t_dark.add_box((0.08, 0.64, 0.78), (lx, -1.75, catwalk_z + 0.42), bevel=0.008)
    steel_d.add_box((0.62, 0.36, 0.28), (-0.30, -1.78, catwalk_z + 1.00), bevel=0.012)

    # --- 6. Overhanging Hip Roof (z = 19.75 .. 21.85) ---
    roof_z0 = top_z - 0.08
    roof_h = 2.15
    # Fascia soffit overhang & 4-sided hip pyramid
    t_dark.add_box((7.35, 7.35, 0.16), (0, 0, roof_z0), bevel=0.02)
    roof.add_pyramid_frustum(7.55, 7.55, 0.38, 0.38, roof_h, (0, 0, roof_z0 + 0.06))
    # Hip ridge caps along the 4 diagonal roof ridges
    for sx in (-1, 1):
        for sy in (-1, 1):
            roof.add_tube(
                (sx * 3.74, sy * 3.74, roof_z0 + 0.08),
                (sx * 0.16, sy * 0.16, roof_z0 + roof_h + 0.08),
                0.055, segments=6,
            )
    # Exposed rafter tails under the eaves
    for side in (-1, 1):
        for i in range(-4, 5):
            pos = i * 0.80
            t_dark.add_box((0.10, 0.95, 0.14), (pos, side * 3.15, roof_z0 - 0.12), bevel=0.008)
            t_dark.add_box((0.95, 0.10, 0.14), (side * 3.15, pos, roof_z0 - 0.12), bevel=0.008)

    # --- 7. Rooftop Lightning Rod + Anemometer Mast (z = 21.85 .. 25.10) ---
    peak_z = roof_z0 + roof_h + 0.06
    steel_d.add_box((0.46, 0.46, 0.16), (0, 0, peak_z + 0.06), bevel=0.015)
    # Main lightning rod mast
    steel.add_cylinder(0.055, 3.10, (0, 0, peak_z + 1.60), radius_top=0.018, segments=10)
    chrome.add_cylinder(0.018, 0.45, (0, 0, peak_z + 3.32), radius_top=0.003, segments=8)
    # Weather instrument cross-arm at z = peak_z + 2.15
    arm_z = peak_z + 2.15
    steel.add_cylinder(0.024, 1.85, (0, 0, arm_z), rotation=(0, math.pi / 2, 0), segments=8)
    # 3-cup anemometer on +X end of cross-arm
    anem_x = 0.88
    steel_d.add_cylinder(0.032, 0.24, (anem_x, 0, arm_z + 0.12), segments=8)
    for k in range(3):
        ang = k * (math.tau / 3.0)
        cx = anem_x + math.cos(ang) * 0.22
        cy = math.sin(ang) * 0.22
        chrome.add_tube((anem_x, 0, arm_z + 0.22), (cx, cy, arm_z + 0.22), 0.009, segments=5)
        chrome.add_sphere(0.055, (cx, cy, arm_z + 0.22), u_segments=10, v_segments=6)
    # Wind vane on -X end of cross-arm
    vane_x = -0.88
    steel_d.add_cylinder(0.025, 0.26, (vane_x, 0, arm_z + 0.13), segments=8)
    chrome.add_tube((vane_x - 0.26, 0, arm_z + 0.24), (vane_x + 0.28, 0, arm_z + 0.24), 0.010, segments=6)
    chrome.add_box((0.20, 0.015, 0.14), (vane_x - 0.22, 0, arm_z + 0.24), bevel=0.003)

    for b in (conc, t_dark, t_light, t_cabin, roof, steel, steel_d, chrome, glass, brass):
        b.finalize()

    out_path = os.path.join(OUT_DIR, "watchtower.glb")
    return export_glb(out_path)


# ===========================================================================
# 4. RADIO TOWER (radio_tower.glb)
# 31m summit repeater tower, ground z=0
# ===========================================================================

def build_radio_tower():
    clear_scene()

    # PBR Materials
    mat_concrete = make_pbr_material("Mat_Concrete", (0.45, 0.46, 0.42), metallic=0.0, roughness=0.92)
    mat_steel = make_pbr_material("Mat_TowerSteel", (0.56, 0.60, 0.61), metallic=0.88, roughness=0.28)
    mat_steel_red = make_pbr_material("Mat_TowerRed", (0.76, 0.14, 0.10), metallic=0.45, roughness=0.40)
    mat_steel_dark = make_pbr_material("Mat_SteelDark", (0.14, 0.16, 0.17), metallic=0.80, roughness=0.42)
    mat_chrome = make_pbr_material("Mat_Chrome", (0.90, 0.92, 0.94), metallic=0.97, roughness=0.10, coat=0.4)
    mat_radome = make_pbr_material("Mat_SectorRadome", (0.84, 0.86, 0.85), metallic=0.08, roughness=0.38)
    mat_aviation = make_pbr_material(
        "Mat_Aviation", (1.0, 0.14, 0.08), metallic=0.0, roughness=0.18,
        emission=(1.0, 0.12, 0.06), emission_strength=5.0,
    )

    conc = MeshBuilder("ConcreteFoundationPiers", mat_concrete)
    steel = MeshBuilder("SteelLatticeStructure", mat_steel)
    steel_red = MeshBuilder("AviationBandStructure", mat_steel_red)
    steel_d = MeshBuilder("MountsAndCableLadder", mat_steel_dark)
    chrome = MeshBuilder("ParabolicMicrowaveDish", mat_chrome)
    radome = MeshBuilder("CellularSectorPanels", mat_radome)
    aviation = MeshBuilder("AviationBeacon", mat_aviation)

    tower_z0 = 0.72
    tower_z1 = 30.80
    base_half = 1.72
    top_half = 0.46

    def leg_xy(sx, sy, z):
        t = max(0.0, min(1.0, (z - tower_z0) / (tower_z1 - tower_z0)))
        h = base_half + (top_half - base_half) * t
        return (sx * h, sy * h)

    # --- 1. Concrete Foundation Piers & Ground Junction Box (z = 0 .. 0.80) ---
    for sx in (-1, 1):
        for sy in (-1, 1):
            bx, by = sx * base_half, sy * base_half
            conc.add_pyramid_frustum(0.96, 0.96, 0.64, 0.64, 0.72, (bx, by, 0.0))
            steel_d.add_box((0.50, 0.50, 0.06), (bx, by, 0.74), bevel=0.01)
            for ax in (-0.17, 0.17):
                for ay in (-0.17, 0.17):
                    steel.add_cylinder(0.022, 0.07, (bx + ax, by + ay, 0.79), segments=6)

    # Base cable junction cabinet & concrete plinth
    conc.add_box((1.15, 0.85, 0.22), (0, -0.85, 0.11), bevel=0.02)
    steel_d.add_box((0.92, 0.56, 1.15), (0, -0.85, 0.79), bevel=0.02)

    # --- 2. Tapered 4-Leg Steel Lattice Tower (11 bays up to 30.8m) ---
    n_bays = 11
    bay_h = (tower_z1 - tower_z0) / n_bays
    corners = [(-1, -1), (1, -1), (1, 1), (-1, 1)]

    for bi in range(n_bays):
        za = tower_z0 + bi * bay_h
        zb = za + bay_h
        # Alternate aviation red / galvanized steel on upper 5 bays for classic summit repeater silhouette
        bay_mat = steel_red if (bi >= 6 and bi % 2 == 0) else steel
        leg_r0 = 0.115 - bi * 0.0055
        leg_r1 = 0.115 - (bi + 1) * 0.0055
        strut_r = 0.042 - bi * 0.0018

        # 4 corner leg segments
        for sx, sy in corners:
            p0 = (*leg_xy(sx, sy, za), za)
            p1 = (*leg_xy(sx, sy, zb), zb)
            bay_mat.add_tube(p0, p1, leg_r0, radius_top=leg_r1, segments=8)

        # Horizontal perimeter struts & X-bracing on all 4 faces
        for ci in range(4):
            sx0, sy0 = corners[ci]
            sx1, sy1 = corners[(ci + 1) % 4]
            pa0 = (*leg_xy(sx0, sy0, za), za)
            pa1 = (*leg_xy(sx1, sy1, za), za)
            pb0 = (*leg_xy(sx0, sy0, zb), zb)
            pb1 = (*leg_xy(sx1, sy1, zb), zb)

            bay_mat.add_tube(pb0, pb1, strut_r, segments=6)
            if bi == 0:
                bay_mat.add_tube(pa0, pa1, strut_r, segments=6)
            bay_mat.add_tube(pa0, pb1, strut_r * 0.85, segments=6)
            bay_mat.add_tube(pa1, pb0, strut_r * 0.85, segments=6)

        # Internal horizontal X-tie every 2 bays for structural rigidity
        if bi % 2 == 1:
            p00 = (*leg_xy(-1, -1, zb), zb)
            p11 = (*leg_xy(1, 1, zb), zb)
            p10 = (*leg_xy(1, -1, zb), zb)
            p01 = (*leg_xy(-1, 1, zb), zb)
            bay_mat.add_tube(p00, p11, strut_r * 0.72, segments=6)
            bay_mat.add_tube(p10, p01, strut_r * 0.72, segments=6)

    # Vertical coaxial waveguide ladder running up the -Y interior side
    p_bot_l = (-0.22, -base_half * 0.55, 0.85)
    p_top_l = (-0.22, -top_half * 0.55, 29.2)
    p_bot_r = (0.22, -base_half * 0.55, 0.85)
    p_top_r = (0.22, -top_half * 0.55, 29.2)
    steel_d.add_tube(p_bot_l, p_top_l, 0.028, segments=6)
    steel_d.add_tube(p_bot_r, p_top_r, 0.028, segments=6)
    for k in range(36):
        t = k / 35.0
        yl = p_bot_l[1] + (p_top_l[1] - p_bot_l[1]) * t
        zl = p_bot_l[2] + (p_top_l[2] - p_bot_l[2]) * t
        steel_d.add_tube((-0.22, yl, zl), (0.22, yl, zl), 0.014, segments=5)

    # Mid-height maintenance platform ring at z = 18.8m
    plat_z = 18.80
    plat_h = leg_xy(1, 1, plat_z)[0] + 0.58
    steel_d.add_box((plat_h * 2, plat_h * 2, 0.09), (0, 0, plat_z), bevel=0.012)
    for rz in (plat_z + 0.52, plat_z + 1.05):
        for side in (-1, 1):
            steel.add_tube((-plat_h, side * plat_h, rz), (plat_h, side * plat_h, rz), 0.022, segments=6)
            steel.add_tube((side * plat_h, -plat_h, rz), (side * plat_h, plat_h, rz), 0.022, segments=6)
    for sx in (-1, 1):
        for sy in (-1, 1):
            steel.add_tube((sx * plat_h, sy * plat_h, plat_z), (sx * plat_h, sy * plat_h, plat_z + 1.08), 0.026, segments=6)

    # --- 3. Mid-Height Parabolic Microwave Dish (Mat_Chrome, z = 20.6m) ---
    dish_z = 20.60
    dish_y = leg_xy(1, 1, dish_z)[1] + 0.52
    # Heavy rear mounting collar & standoff yoke
    steel_d.add_box((0.95, 0.22, 0.22), (0, leg_xy(1, 1, dish_z)[1], dish_z), bevel=0.015)
    steel_d.add_tube((0, leg_xy(1, 1, dish_z)[1], dish_z), (0, dish_y, dish_z), 0.085, segments=10)
    # Curved parabolic dish opening toward +Y (local +Z rotated -86 deg around X)
    dish_rot = (math.radians(-86.0), 0.0, 0.0)
    dish_center = Vector((0.0, dish_y, dish_z))
    chrome.add_paraboloid_dish(
        radius=1.35, depth=0.42, thickness=0.055,
        location=dish_center, rotation=dish_rot,
        radial_segs=28, ring_segs=7,
    )
    # Outer rolled rim ring & focal feed horn with 3 tripod struts
    dish_mat = Matrix.Translation(dish_center) @ Euler(dish_rot, "XYZ").to_matrix().to_4x4()
    feed_pt = dish_mat @ Vector((0, 0, 0.92))
    chrome.add_arc_ring(1.35, 0.042, dish_mat @ Vector((0, 0, 0.41)), arc_steps=24, tube_segments=6, rotation=dish_rot)
    steel_d.add_tube(dish_center, feed_pt, 0.045, segments=8)
    chrome.add_cylinder(0.11, 0.24, feed_pt, rotation=dish_rot, segments=12, radius_top=0.075)
    for k in range(3):
        ang = k * (math.tau / 3.0) + math.pi / 6
        rim_pt = dish_mat @ Vector((math.cos(ang) * 1.18, math.sin(ang) * 1.18, 0.34))
        steel_d.add_tube(rim_pt, feed_pt, 0.018, segments=6)

    # --- 4. 3 Top Cellular / Telemetry Sector Panels (z = 26.8m .. 29.8m) ---
    sec_z = 28.20
    sec_r = 1.28
    for i in range(3):
        ang = i * (math.tau / 3.0) + math.radians(30)
        ux, uy = math.cos(ang), math.sin(ang)
        px, py = ux * sec_r, uy * sec_r
        # Dual horizontal standoff mounting booms
        for bz in (sec_z - 1.05, sec_z + 1.05):
            steel_d.add_tube((0, 0, bz), (px - ux * 0.14, py - uy * 0.14, bz), 0.036, segments=6)
            steel_d.add_box((0.18, 0.18, 0.18), (px - ux * 0.14, py - uy * 0.14, bz), rotation=(0, 0, ang), bevel=0.01)
        # Beveled rectangular sector antenna radome (facing radially outward)
        radome.add_box(
            (0.24, 0.56, 3.15),
            (px, py, sec_z),
            rotation=(0, 0, ang),
            bevel=0.035,
            bevel_segments=2,
        )
        # Rear mounting rail spine
        steel_d.add_box(
            (0.08, 0.18, 2.75),
            (px - ux * 0.14, py - uy * 0.14, sec_z),
            rotation=(0, 0, ang),
            bevel=0.008,
        )

    # --- 5. Top Cap Plate, Lightning Spikes & Pulsing Red Aviation Beacon (z = 31.2m) ---
    steel_d.add_box((1.05, 1.05, 0.10), (0, 0, tower_z1 + 0.02), bevel=0.015)
    # Central beacon pedestal
    steel_d.add_cylinder(0.14, 0.28, (0, 0, tower_z1 + 0.18), segments=12)
    # Glowing red aviation beacon sphere (Mat_Aviation)
    aviation.add_sphere(0.22, (0, 0, tower_z1 + 0.44), u_segments=16, v_segments=12)
    # Protective wire guard cage around beacon
    steel_d.add_arc_ring(0.27, 0.012, (0, 0, tower_z1 + 0.44), arc_steps=16, rotation=(math.pi / 2, 0, 0))
    steel_d.add_arc_ring(0.27, 0.012, (0, 0, tower_z1 + 0.44), arc_steps=16, rotation=(math.pi / 2, 0, math.pi / 2))
    # Twin slender lightning arrestor spikes flanking the top cap
    for sx in (-0.42, 0.42):
        steel.add_cylinder(0.022, 1.65, (sx, 0, tower_z1 + 0.85), radius_top=0.004, segments=8)

    for b in (conc, steel, steel_red, steel_d, chrome, radome, aviation):
        b.finalize()

    out_path = os.path.join(OUT_DIR, "radio_tower.glb")
    return export_glb(out_path)


# ===========================================================================
# Main Entry Point
# ===========================================================================

def main():
    print("=== Horizonte Selvagem — Building Architectural Structures ===")
    results = {}
    results["research_station.glb"] = build_research_station()
    results["ranger_cabin.glb"] = build_ranger_cabin()
    results["watchtower.glb"] = build_watchtower()
    results["radio_tower.glb"] = build_radio_tower()
    print("=== Summary ===")
    for fname, kb in results.items():
        status = "OK" if kb < 2048.0 else "WARNING (>2MB)"
        print(f"  {fname}: {kb:.1f} KB [{status}]")


if __name__ == "__main__":
    main()
