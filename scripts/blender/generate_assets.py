"""
Headless Blender 4.0 procedural 3D PBR asset generator for Horizonte Selvagem.
Run via: blender --background --python scripts/blender/generate_assets.py

Generates:
  - public/assets/models/blender/expedition_buggy.glb
  - public/assets/models/blender/canyon_boulders.glb
  - public/assets/models/blender/aurora_crystal.glb
"""

import math
import os
import random
import bpy
import bmesh
from mathutils import Vector, Euler, Matrix

OUT_DIR = os.path.abspath("public/assets/models/blender")
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_pbr_material(name, base_color, metallic=0.0, roughness=0.5, coat=0.0,
                      emission=None, emission_strength=0.0, alpha=1.0):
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


def add_bevel(obj, width=0.04, segments=2):
    mod = obj.modifiers.new(name="Bevel", type="BEVEL")
    mod.width = width
    mod.segments = segments
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(30)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=mod.name)


def smooth_shade(obj):
    mesh = obj.data
    for poly in mesh.polygons:
        poly.use_smooth = True


def assign_mat(obj, mat):
    if obj.data.materials:
        obj.data.materials[0] = mat
    else:
        obj.data.materials.append(mat)


def create_box(name, size, location, rotation=(0, 0, 0), mat=None, bevel=0.03):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=location, rotation=rotation)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel > 0:
        add_bevel(obj, width=bevel, segments=2)
    smooth_shade(obj)
    if mat:
        assign_mat(obj, mat)
    return obj


def create_cylinder(name, radius, depth, location, rotation=(0, 0, 0), vertices=16, mat=None, bevel=0.0):
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=vertices, radius=radius, depth=depth, location=location, rotation=rotation
    )
    obj = bpy.context.active_object
    obj.name = name
    if bevel > 0:
        add_bevel(obj, width=bevel, segments=2)
    smooth_shade(obj)
    if mat:
        assign_mat(obj, mat)
    return obj


def create_tube(name, p1, p2, radius, mat, vertices=10):
    v1 = Vector(p1)
    v2 = Vector(p2)
    diff = v2 - v1
    length = diff.length
    mid = (v1 + v2) * 0.5
    rot = diff.to_track_quat("Z", "Y").to_euler()
    return create_cylinder(name, radius, length, mid, rot, vertices=vertices, mat=mat)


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


def build_expedition_buggy():
    """
    Sculpted off-road expedition buggy in Blender coordinates:
    Three.js expects -Z forward, +Y up, +X right.
    Blender's glTF exporter converts Blender (X, Y, Z_up) -> Three.js (X, Z_up, -Y).
    So in Blender space:
      +X = right
      +Y = forward (maps to -Z in Three.js!)
      +Z = up (maps to +Y in Three.js!)
    """
    clear_scene()

    # PBR Materials showcasing Roughness Map (chrome vs rust/matte), clearcoat paint, emissive, SSS flag
    mat_body = make_pbr_material("Mat_BodyPaint", (0.72, 0.30, 0.12), metallic=0.35, roughness=0.36, coat=0.7)
    mat_accent = make_pbr_material("Mat_TealAccent", (0.12, 0.38, 0.38), metallic=0.42, roughness=0.40, coat=0.55)
    mat_rust = make_pbr_material("Mat_RustSteel", (0.28, 0.16, 0.11), metallic=0.65, roughness=0.84)
    mat_chrome = make_pbr_material("Mat_Chrome", (0.86, 0.89, 0.92), metallic=0.96, roughness=0.14)
    mat_dark = make_pbr_material("Mat_DarkSteel", (0.09, 0.12, 0.11), metallic=0.55, roughness=0.64)
    mat_tire = make_pbr_material("Mat_TireRubber", (0.05, 0.055, 0.055), metallic=0.0, roughness=0.94)
    mat_seat = make_pbr_material("Mat_SeatLeather", (0.14, 0.11, 0.09), metallic=0.0, roughness=0.82)
    mat_glass = make_pbr_material("Mat_Windshield", (0.52, 0.78, 0.76), metallic=0.12, roughness=0.08, coat=0.9, alpha=0.58)
    mat_lamp = make_pbr_material("Mat_Headlight", (1.0, 0.92, 0.72), roughness=0.18, emission=(1.0, 0.88, 0.55), emission_strength=3.0)
    mat_brake = make_pbr_material("Mat_BrakeLight", (0.65, 0.06, 0.04), roughness=0.28, emission=(1.0, 0.12, 0.06), emission_strength=2.2)
    mat_cargo = make_pbr_material("Mat_CargoCrate", (0.24, 0.31, 0.21), metallic=0.15, roughness=0.76)
    mat_jerry = make_pbr_material("Mat_JerryCan", (0.66, 0.11, 0.09), metallic=0.25, roughness=0.48)
    mat_flag = make_pbr_material("Mat_FlagSSS", (0.86, 0.14, 0.11), metallic=0.0, roughness=0.78)

    # Parent empty for chassis
    chassis = bpy.data.objects.new("BuggyChassis", None)
    bpy.context.collection.objects.link(chassis)

    parts = []
    # Main armored hull & sloped nose hood
    parts.append(create_box("HullBase", (1.76, 3.55, 0.44), (0, 0.05, 0.66), mat=mat_body, bevel=0.08))
    parts.append(create_box("HullLowerSkid", (1.42, 3.35, 0.22), (0, 0.05, 0.44), mat=mat_rust, bevel=0.05))
    parts.append(create_box("HoodSlope", (1.56, 1.18, 0.36), (0, 1.48, 0.92), rotation=(math.radians(-14), 0, 0), mat=mat_body, bevel=0.07))
    parts.append(create_box("HoodScoop", (0.64, 0.58, 0.16), (0, 1.32, 1.12), rotation=(math.radians(-10), 0, 0), mat=mat_accent, bevel=0.03))

    # Sculpted wheel arch fenders (left & right, front & rear)
    for sx in (-1, 1):
        parts.append(create_box(f"FenderFront_{sx}", (0.34, 1.02, 0.14), (sx * 0.96, 1.28, 0.96), rotation=(0, sx * math.radians(10), 0), mat=mat_accent, bevel=0.03))
        parts.append(create_box(f"FenderRear_{sx}", (0.36, 1.10, 0.15), (sx * 0.96, -1.28, 0.98), rotation=(0, sx * math.radians(10), 0), mat=mat_accent, bevel=0.03))
        parts.append(create_box(f"SideRocker_{sx}", (0.16, 1.75, 0.20), (sx * 0.94, 0.0, 0.56), mat=mat_dark, bevel=0.03))

    # Chrome Front Bullbar & Skid Guard (high metallic / low roughness for specular split)
    parts.append(create_tube("BullbarMain", (-0.82, 1.98, 0.64), (0.82, 1.98, 0.64), 0.045, mat_chrome))
    parts.append(create_tube("BullbarTop", (-0.64, 2.02, 0.96), (0.64, 2.02, 0.96), 0.038, mat_chrome))
    for sx in (-1, 1):
        parts.append(create_tube(f"BullbarPost_{sx}", (sx * 0.52, 1.92, 0.54), (sx * 0.56, 2.02, 0.96), 0.036, mat_chrome))
        parts.append(create_tube(f"BullbarWing_{sx}", (sx * 0.82, 1.98, 0.64), (sx * 0.64, 2.02, 0.96), 0.034, mat_chrome))

    # Tubular Roll Cage (connected structural frame)
    cage_pts = [
        ((-0.74, 0.72, 0.88), (-0.68, 0.36, 1.96)),   # A-pillar L
        ((0.74, 0.72, 0.88), (0.68, 0.36, 1.96)),     # A-pillar R
        ((-0.74, -0.92, 0.92), (-0.68, -0.82, 1.96)), # B-pillar L
        ((0.74, -0.92, 0.92), (0.68, -0.82, 1.96)),   # B-pillar R
        ((-0.68, 0.36, 1.96), (-0.68, -0.82, 1.96)),  # Roof rail L
        ((0.68, 0.36, 1.96), (0.68, -0.82, 1.96)),    # Roof rail R
        ((-0.68, 0.36, 1.96), (0.68, 0.36, 1.96)),    # Roof front bar
        ((-0.68, -0.82, 1.96), (0.68, -0.82, 1.96)),  # Roof rear bar
        ((-0.68, -0.82, 1.96), (-0.70, -1.68, 1.04)), # Rear diagonal L
        ((0.68, -0.82, 1.96), (0.70, -1.68, 1.04)),   # Rear diagonal R
    ]
    for i, (a, b) in enumerate(cage_pts):
        parts.append(create_tube(f"RollCage_{i}", a, b, 0.042, mat_dark))

    # Roof LED Lightbar
    parts.append(create_box("LightbarHousing", (1.08, 0.14, 0.12), (0, 0.42, 2.04), mat=mat_chrome, bevel=0.02))
    parts.append(create_box("LightbarLens", (0.98, 0.04, 0.07), (0, 0.49, 2.04), mat=mat_lamp, bevel=0.01))

    # Windshield
    parts.append(create_box("Windshield", (1.42, 0.045, 0.78), (0, 0.56, 1.48), rotation=(math.radians(22), 0, 0), mat=mat_glass, bevel=0.01))

    # Interior: Dashboard, Steering Wheel, Twin Bucket Seats
    parts.append(create_box("Dashboard", (1.42, 0.32, 0.24), (0, 0.58, 1.04), mat=mat_dark, bevel=0.04))
    parts.append(create_cylinder("SteeringRim", 0.17, 0.04, (-0.38, 0.36, 1.18), rotation=(math.radians(65), 0, 0), vertices=16, mat=mat_dark))
    for sx in (-0.40, 0.40):
        parts.append(create_box(f"SeatBase_{sx:.1f}", (0.54, 0.56, 0.16), (sx, -0.10, 0.94), mat=mat_seat, bevel=0.04))
        parts.append(create_box(f"SeatBack_{sx:.1f}", (0.52, 0.16, 0.68), (sx, -0.44, 1.24), rotation=(math.radians(-14), 0, 0), mat=mat_seat, bevel=0.04))

    # Headlights & Brake Lights
    for sx in (-0.58, 0.58):
        parts.append(create_cylinder(f"HeadlightBezel_{sx:.1f}", 0.15, 0.14, (sx, 1.98, 0.92), rotation=(math.radians(90), 0, 0), vertices=16, mat=mat_chrome))
        parts.append(create_cylinder(f"HeadlightLens_{sx:.1f}", 0.125, 0.06, (sx, 2.03, 0.92), rotation=(math.radians(90), 0, 0), vertices=16, mat=mat_lamp))
        parts.append(create_box(f"BrakeLight_{sx:.1f}", (0.34, 0.06, 0.12), (sx, -1.84, 0.80), mat=mat_brake, bevel=0.015))

    # Quad Chrome Nitro Exhaust Pipes (for Emissive Bloom flames!)
    for sx in (-0.42, -0.24, 0.24, 0.42):
        parts.append(create_cylinder(f"ExhaustPipe_{sx:.2f}", 0.062, 0.44, (sx, -1.94, 0.58), rotation=(math.radians(82), 0, 0), vertices=14, mat=mat_chrome))

    # Rear Expedition Cargo Crate & Red Jerry Can
    parts.append(create_box("CargoBox", (1.16, 0.68, 0.48), (0, -1.36, 1.12), mat=mat_cargo, bevel=0.04))
    parts.append(create_box("JerryCan", (0.36, 0.22, 0.44), (-0.42, -1.36, 1.56), mat=mat_jerry, bevel=0.03))
    parts.append(create_cylinder("JerryCap", 0.055, 0.10, (-0.42, -1.36, 1.82), vertices=10, mat=mat_dark))

    # Whip Antenna + Tattered Red Expedition Flag (subdivided mesh for wind + Subsurface Scattering!)
    parts.append(create_tube("WhipAntenna", (0.72, -1.05, 1.05), (0.76, -1.24, 3.05), 0.016, mat_chrome, vertices=8))

    # Create subdivided tattered pennant flag attached at (0.76, -1.24, 2.95) trailing toward -Y
    bm = bmesh.new()
    cols, rows = 10, 5
    flag_len, flag_h = 0.92, 0.44
    verts = []
    for c in range(cols + 1):
        u = c / cols
        row_v = []
        for r in range(rows + 1):
            v = r / rows
            # Taper into a swallowtail/tattered desert pennant
            taper = 1.0 - 0.38 * u
            notch = 0.12 * math.sin(v * math.pi) if c == cols else 0.0
            px = 0.76 + math.sin(u * 3.8) * 0.045 * u
            py = -1.24 - (u * flag_len - notch)
            pz = 2.74 + (v - 0.5) * flag_h * taper
            row_v.append(bm.verts.new((px, py, pz)))
        verts.append(row_v)
    for c in range(cols):
        for r in range(rows):
            bm.faces.new((verts[c][r], verts[c + 1][r], verts[c + 1][r + 1], verts[c][r + 1]))
    flag_mesh = bpy.data.meshes.new("BuggyFlagMesh")
    bm.to_mesh(flag_mesh)
    bm.free()
    flag_obj = bpy.data.objects.new("BuggyFlag", flag_mesh)
    bpy.context.collection.objects.link(flag_obj)
    smooth_shade(flag_obj)
    assign_mat(flag_obj, mat_flag)
    parts.append(flag_obj)

    for p in parts:
        p.parent = chassis

    # 4 Sculpted Off-Road Knobby Wheels (separate named roots for Three.js steering/spinning!)
    wheel_specs = [
        ("Wheel_FL", (-1.02, 1.28, 0.43)),
        ("Wheel_FR", (1.02, 1.28, 0.43)),
        ("Wheel_RL", (-1.02, -1.28, 0.43)),
        ("Wheel_RR", (1.02, -1.28, 0.43)),
    ]
    for wname, (wx, wy, wz) in wheel_specs:
        wroot = bpy.data.objects.new(wname, None)
        wroot.location = (wx, wy, wz)
        bpy.context.collection.objects.link(wroot)

        tire = create_cylinder(f"{wname}_Tire", 0.43, 0.34, (0, 0, 0), rotation=(0, math.radians(90), 0), vertices=24, mat=mat_tire, bevel=0.05)
        tire.parent = wroot
        rim = create_cylinder(f"{wname}_Rim", 0.23, 0.36, (0, 0, 0), rotation=(0, math.radians(90), 0), vertices=14, mat=mat_chrome, bevel=0.02)
        rim.parent = wroot
        hub = create_cylinder(f"{wname}_Hub", 0.11, 0.39, (0, 0, 0), rotation=(0, math.radians(90), 0), vertices=10, mat=mat_dark)
        hub.parent = wroot

        # Knobby off-road tread blocks around circumference
        for k in range(14):
            ang = (k / 14.0) * math.tau
            ly = math.cos(ang) * 0.425
            lz = math.sin(ang) * 0.425
            lug = create_box(
                f"{wname}_Lug_{k}",
                (0.28, 0.075, 0.045),
                (0.0, ly, lz),
                rotation=(ang + math.radians(90), 0, 0),
                mat=mat_tire,
                bevel=0.008,
            )
            lug.parent = wroot

    export_glb(os.path.join(OUT_DIR, "expedition_buggy.glb"))


def build_canyon_boulders():
    """3 distinct multi-scale displaced rocky outcrops with sharp crevices & cliffs."""
    clear_scene()
    mat_rock = make_pbr_material("Mat_CanyonRock", (0.44, 0.42, 0.37), metallic=0.04, roughness=0.90)
    rng = random.Random(2026)

    for variant in range(3):
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=3, radius=1.0, location=(variant * 3.0, 0, 0))
        obj = bpy.context.active_object
        obj.name = f"CanyonBoulder_{variant}"
        mesh = obj.data

        # Multi-frequency stratified canyon displacement
        sx = rng.uniform(0.95, 1.35)
        sy = rng.uniform(0.85, 1.25)
        sz = rng.uniform(0.65, 1.05)
        phase = variant * 2.1
        for v in mesh.vertices:
            p = v.co
            n1 = math.sin(p.x * 2.7 + phase) * math.cos(p.y * 2.3 - phase) * math.sin(p.z * 2.9)
            n2 = math.sin(p.x * 6.4 - p.y * 5.2 + phase) * 0.35
            strata = math.sin(p.z * 9.5 + n1 * 1.4) * 0.08
            disp = 1.0 + n1 * 0.24 + n2 * 0.12 + strata
            v.co = Vector((p.x * sx * disp, p.y * sy * disp, p.z * sz * disp))
            if v.co.z < -0.52:
                v.co.z = -0.52  # flat grounded base

        obj.location = (0, 0, 0)
        assign_mat(obj, mat_rock)
        # Keep crisp faceted rock planes for normal/rim light highlights
        for poly in mesh.polygons:
            poly.use_smooth = False

    export_glb(os.path.join(OUT_DIR, "canyon_boulders.glb"))


def build_aurora_crystal():
    """Sculpted hexagonal Aurora Crystal cluster on a mossy stone plinth."""
    clear_scene()
    mat_crystal = make_pbr_material(
        "Mat_AuroraCrystal",
        (0.32, 0.94, 0.84),
        metallic=0.18,
        roughness=0.14,
        coat=0.95,
        emission=(0.14, 0.88, 0.76),
        emission_strength=2.6,
    )
    mat_plinth = make_pbr_material("Mat_CrystalPlinth", (0.28, 0.30, 0.26), metallic=0.05, roughness=0.92)

    root = bpy.data.objects.new("AuroraArtifact", None)
    bpy.context.collection.objects.link(root)

    # Jagged stone plinth
    plinth = create_cylinder("Plinth", 0.62, 0.34, (0, 0, 0.17), vertices=7, mat=mat_plinth, bevel=0.05)
    plinth.parent = root

    # Main central crystal spire + 4 angled shards
    shard_specs = [
        ((0, 0, 1.05), (0.04, -0.05, 0.2), 0.22, 1.55),
        ((0.28, 0.14, 0.72), (0.28, -0.32, 0.8), 0.13, 0.95),
        ((-0.26, 0.16, 0.68), (0.34, 0.26, -0.5), 0.12, 0.88),
        ((0.12, -0.28, 0.62), (-0.36, -0.18, 1.4), 0.11, 0.78),
        ((-0.20, -0.22, 0.56), (-0.30, 0.34, -1.1), 0.10, 0.70),
    ]
    for idx, (loc, rot, rad, h) in enumerate(shard_specs):
        bpy.ops.mesh.primitive_cone_add(
            vertices=6, radius1=rad, radius2=rad * 0.18, depth=h, location=loc, rotation=rot
        )
        shard = bpy.context.active_object
        shard.name = f"CrystalShard_{idx}"
        assign_mat(shard, mat_crystal)
        for poly in shard.data.polygons:
            poly.use_smooth = False
        shard.parent = root

    export_glb(os.path.join(OUT_DIR, "aurora_crystal.glb"))


if __name__ == "__main__":
    build_expedition_buggy()
    build_canyon_boulders()
    build_aurora_crystal()
    print("[Blender] All 3D PBR assets generated successfully.")
