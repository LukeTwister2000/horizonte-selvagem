"""
Headless Blender 4.0 procedural 3D PBR Environment & Expedition Props generator
for Horizonte Selvagem.

Run via:
    blender --background --python scripts/blender/build_props.py

Generates 7 sculpted PBR .glb assets in public/assets/models/blender/:
  1. canyon_boulders.glb  - 3 stratified canyon rock formations (CanyonBoulder_0..2)
  2. aurora_crystal.glb   - Octagonal mossy pedestal + 7 Aurora crystal spires + floating energy ring
  3. supply_cache.glb     - Military pelican supply crate + latches + telemetry strip + jerrycan + antenna
  4. campfire.glb         - 10 sculpted river stones + glowing embers + charred split logs + iron tripod
  5. berry_bush.glb       - Branching woody stems + sculpted layered foliage + glossy ruby berries
  6. fallen_log.glb       - Curved fluted fallen trunk + end-grain & hollow end + branches + mushrooms & moss
  7. scrap_pile.glb       - Corrugated sheet + rusted gear + flanged pipe + broken solar frame + toolbox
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
# Core Scene, Material & Geometry Helpers
# ---------------------------------------------------------------------------

def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_pbr_material(
    name,
    base_color,
    metallic=0.0,
    roughness=0.5,
    coat=0.0,
    coat_roughness=0.1,
    emission=None,
    emission_strength=0.0,
    alpha=1.0,
    use_vertex_color=False,
    vertex_color_layer="Col",
):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    bsdf = nodes.get("Principled BSDF")

    if use_vertex_color:
        vc_node = nodes.new(type="ShaderNodeVertexColor")
        vc_node.layer_name = vertex_color_layer
        links.new(vc_node.outputs["Color"], bsdf.inputs["Base Color"])
    else:
        bsdf.inputs["Base Color"].default_value = (*base_color, 1.0)

    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if "Coat Roughness" in bsdf.inputs:
        bsdf.inputs["Coat Roughness"].default_value = coat_roughness
    if emission is not None and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    if alpha < 1.0:
        bsdf.inputs["Alpha"].default_value = alpha
        mat.blend_method = "BLEND"
    return mat


def assign_mat(obj, mat):
    if obj.data.materials:
        obj.data.materials[0] = mat
    else:
        obj.data.materials.append(mat)


def set_shading(obj, smooth=True):
    for poly in obj.data.polygons:
        poly.use_smooth = smooth


def add_bevel(obj, width=0.03, segments=2, angle_deg=30):
    mod = obj.modifiers.new(name="Bevel", type="BEVEL")
    mod.width = width
    mod.segments = segments
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(angle_deg)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=mod.name)


def new_mesh_object(name, bm, mat=None, smooth=True, parent=None, location=(0, 0, 0), rotation=(0, 0, 0)):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(f"{name}Mesh")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    obj.rotation_euler = rotation
    bpy.context.collection.objects.link(obj)
    set_shading(obj, smooth=smooth)
    if mat is not None:
        assign_mat(obj, mat)
    if parent is not None:
        obj.parent = parent
    return obj


def create_box(name, size, location, rotation=(0, 0, 0), mat=None, bevel=0.02, segments=2, smooth=True, parent=None):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=location, rotation=rotation)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel > 0:
        add_bevel(obj, width=bevel, segments=segments)
    set_shading(obj, smooth=smooth)
    if mat:
        assign_mat(obj, mat)
    if parent:
        obj.parent = parent
    return obj


def create_cylinder(
    name,
    radius,
    depth,
    location,
    rotation=(0, 0, 0),
    vertices=16,
    mat=None,
    bevel=0.0,
    smooth=True,
    parent=None,
):
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=vertices, radius=radius, depth=depth, location=location, rotation=rotation
    )
    obj = bpy.context.active_object
    obj.name = name
    if bevel > 0:
        add_bevel(obj, width=bevel, segments=2)
    set_shading(obj, smooth=smooth)
    if mat:
        assign_mat(obj, mat)
    if parent:
        obj.parent = parent
    return obj


def create_tube(name, p1, p2, radius1, radius2=None, mat=None, vertices=10, smooth=True, parent=None):
    if radius2 is None:
        radius2 = radius1
    v1 = Vector(p1)
    v2 = Vector(p2)
    diff = v2 - v1
    length = diff.length
    if length < 1e-6:
        return None
    mid = (v1 + v2) * 0.5
    rot = diff.to_track_quat("Z", "Y").to_euler()
    bpy.ops.mesh.primitive_cone_add(
        vertices=vertices, radius1=radius1, radius2=radius2, depth=length, location=mid, rotation=rot
    )
    obj = bpy.context.active_object
    obj.name = name
    set_shading(obj, smooth=smooth)
    if mat:
        assign_mat(obj, mat)
    if parent:
        obj.parent = parent
    return obj


def create_curved_tube(name, points, radii, vertices=12, cap_ends=True, mat=None, smooth=True, parent=None, noise_fn=None):
    """Build a smooth swept tube along a 3D polyline with per-ring radius and optional surface displacement."""
    bm = bmesh.new()
    rings = []
    n_pts = len(points)

    prev_up = Vector((0, 0, 1))
    for i, pt in enumerate(points):
        p = Vector(pt)
        if i == 0:
            tangent = (Vector(points[1]) - p).normalized()
        elif i == n_pts - 1:
            tangent = (p - Vector(points[i - 1])).normalized()
        else:
            tangent = (Vector(points[i + 1]) - Vector(points[i - 1])).normalized()

        if abs(tangent.dot(prev_up)) > 0.96:
            ref = Vector((1, 0, 0))
        else:
            ref = prev_up
        side = tangent.cross(ref).normalized()
        up = side.cross(tangent).normalized()
        prev_up = up

        r = radii[i]
        u = i / max(1, n_pts - 1)
        ring = []
        for k in range(vertices):
            ang = (k / vertices) * math.tau
            radial = side * math.cos(ang) + up * math.sin(ang)
            rad = r
            if noise_fn is not None:
                rad = noise_fn(u, ang, r, p, radial)
            ring.append(bm.verts.new(p + radial * rad))
        rings.append(ring)

    for i in range(n_pts - 1):
        r0 = rings[i]
        r1 = rings[i + 1]
        for k in range(vertices):
            kn = (k + 1) % vertices
            bm.faces.new((r0[k], r0[kn], r1[kn], r1[k]))

    if cap_ends and len(rings) >= 2:
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])

    return new_mesh_object(name, bm, mat=mat, smooth=smooth, parent=parent)


def ground_root(root_obj, target_z=0.0):
    """Shift a parent root object along Z so the lowest mesh vertex in its hierarchy sits at target_z."""
    bpy.context.view_layer.update()
    min_z = float("inf")
    for obj in bpy.data.objects:
        if obj.type != "MESH":
            continue
        mw = obj.matrix_world
        for v in obj.data.vertices:
            wz = (mw @ v.co).z
            if wz < min_z:
                min_z = wz
    if min_z < float("inf"):
        root_obj.location.z += target_z - min_z
        bpy.context.view_layer.update()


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
    print(f"[Blender] Exported {os.path.basename(filepath)} ({size_kb:.1f} KB) -> {filepath}")
    return size_kb


# ---------------------------------------------------------------------------
# 1. CANYON BOULDERS (canyon_boulders.glb)
# ---------------------------------------------------------------------------

def build_canyon_boulders():
    """
    3 distinct sculpted stratified canyon rock formations (CanyonBoulder_0..2).
    Uses subdivisions=4 icospheres with multi-frequency sedimentary ledges,
    vertical crevices, flat grounded base at z=0, and vertex-colored mossy top
    faces on a single material per boulder so Three.js InstancedMesh keeps
    exactly 3 variants cleanly.
    """
    clear_scene()
    mat_rock = make_pbr_material(
        "Mat_CanyonRock",
        (0.46, 0.42, 0.36),
        metallic=0.04,
        roughness=0.90,
        use_vertex_color=True,
        vertex_color_layer="Col",
    )

    specs = [
        # (seed, scale_xyz, strata_freq, moss_height_thresh, rock_tint)
        (101, (1.28, 1.05, 0.92), 10.5, 0.62, (0.48, 0.41, 0.34)),  # Wide stepped canyon mesa rock
        (202, (1.02, 1.18, 1.18), 13.0, 0.68, (0.43, 0.40, 0.36)),  # Tall craggy cliff spire
        (303, (1.38, 0.92, 0.76), 9.0, 0.58, (0.50, 0.43, 0.35)),   # Low stratified outcrop slab
    ]

    for variant, (seed, (sx, sy, sz), strata_freq, moss_thresh, base_rgb) in enumerate(specs):
        rng = random.Random(seed)
        phase_a = rng.uniform(0, math.tau)
        phase_b = rng.uniform(0, math.tau)
        phase_c = rng.uniform(0, math.tau)

        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=4, radius=1.0)

        # Displace vertices into stratified canyon rock with ledges & crevices
        for v in bm.verts:
            p = v.co.copy()
            # Broad angular silhouette modulation
            broad = (
                math.sin(p.x * 2.4 + phase_a) * math.cos(p.y * 2.1 + phase_b) * 0.22
                + math.cos(p.z * 2.8 - p.x * 1.9 + phase_c) * 0.16
            )
            # Sedimentary horizontal strata (stepped terrace shelves)
            strata_raw = math.sin(p.z * strata_freq + broad * 2.1 + p.x * 1.3)
            strata = math.copysign(abs(strata_raw) ** 0.55, strata_raw) * 0.085

            # Sharp vertical fissures / crevices
            crevice_wave = abs(math.sin(p.x * 4.7 + p.y * 3.9 + phase_a))
            crevice = -0.11 * max(0.0, 1.0 - crevice_wave * 4.5)

            # Fine rocky crags
            crag = (
                math.sin(p.x * 8.3 - p.y * 7.1 + p.z * 6.5 + phase_b) * 0.045
                + math.cos(p.x * 13.1 + p.y * 11.7 - p.z * 9.3) * 0.022
            )

            disp = 1.0 + broad + strata + crevice + crag
            nx = p.x * sx * disp
            ny = p.y * sy * disp
            nz = p.z * sz * disp

            # Flatten bottom slightly to form a solid grounded base
            v.co = Vector((nx, ny, nz))

        # Flatten lower 22% into a grounded base and shift min_z -> 0.0
        zs = [v.co.z for v in bm.verts]
        z_min, z_max = min(zs), max(zs)
        cut_z = z_min + (z_max - z_min) * 0.22
        for v in bm.verts:
            if v.co.z < cut_z:
                v.co.z = cut_z
        # Shift so grounded flat base is exactly z = 0
        for v in bm.verts:
            v.co.z -= cut_z

        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

        mesh = bpy.data.meshes.new(f"CanyonBoulder_{variant}Mesh")
        bm.to_mesh(mesh)
        bm.free()

        # Paint vertex colors: stratified canyon hues, dark crevices, subtle mossy top faces
        color_attr = mesh.color_attributes.new(name="Col", type="FLOAT_COLOR", domain="CORNER")
        max_h = max(v.co.z for v in mesh.vertices) or 1.0

        for poly in mesh.polygons:
            poly.use_smooth = False  # crisp faceted canyon rock planes
            n = poly.normal
            c = poly.center
            h_norm = c.z / max_h

            # Subtle horizontal band variation
            band = math.sin(c.z * strata_freq * 0.85 + phase_a) * 0.06
            # Darken undersides and crevices
            ao = 0.68 + 0.32 * max(0.0, min(1.0, h_norm * 1.15))
            if n.z < -0.1:
                ao *= 0.72

            r = base_rgb[0] * ao + band * 0.9
            g = base_rgb[1] * ao + band * 0.6
            b = base_rgb[2] * ao + band * 0.3

            # Subtle mossy top faces where normal points upward and height is near top ledges
            moss_noise = 0.5 + 0.5 * math.sin(c.x * 5.2 + phase_b) * math.cos(c.y * 4.8 - phase_c)
            if n.z > 0.58 and h_norm > moss_thresh * 0.65:
                moss_w = min(1.0, (n.z - 0.58) * 2.4) * (0.45 + 0.55 * moss_noise)
                moss_rgb = (0.20, 0.34, 0.16)
                r = r * (1.0 - moss_w) + moss_rgb[0] * moss_w
                g = g * (1.0 - moss_w) + moss_rgb[1] * moss_w
                b = b * (1.0 - moss_w) + moss_rgb[2] * moss_w

            col = (max(0.0, min(1.0, r)), max(0.0, min(1.0, g)), max(0.0, min(1.0, b)), 1.0)
            for loop_idx in poly.loop_indices:
                color_attr.data[loop_idx].color = col

        obj = bpy.data.objects.new(f"CanyonBoulder_{variant}", mesh)
        obj.location = (0, 0, 0)
        bpy.context.collection.objects.link(obj)
        assign_mat(obj, mat_rock)

    return export_glb(os.path.join(OUT_DIR, "canyon_boulders.glb"))


# ---------------------------------------------------------------------------
# 2. AURORA CRYSTAL (aurora_crystal.glb)
# ---------------------------------------------------------------------------

def make_hex_crystal(name, radius, height, location, rotation, mat, parent):
    """Create a sculpted faceted hexagonal crystal spire with asymmetric pyramidal tip."""
    bm = bmesh.new()
    sides = 6
    base_ring = []
    mid_ring = []
    shoulder_ring = []

    z_mid = height * 0.42
    z_shoulder = height * 0.76

    for k in range(sides):
        ang = (k / sides) * math.tau
        # Slight natural hexagonal asymmetry
        asym = 1.0 + 0.08 * math.sin(ang * 2.0 + height)
        rb = radius * asym
        rm = radius * 1.06 * asym
        rs = radius * 0.84 * asym
        ca, sa = math.cos(ang), math.sin(ang)
        base_ring.append(bm.verts.new((ca * rb, sa * rb, 0.0)))
        mid_ring.append(bm.verts.new((ca * rm, sa * rm, z_mid)))
        shoulder_ring.append(bm.verts.new((ca * rs, sa * rs, z_shoulder)))

    tip = bm.verts.new((radius * 0.06, -radius * 0.04, height))

    for k in range(sides):
        kn = (k + 1) % sides
        bm.faces.new((base_ring[k], base_ring[kn], mid_ring[kn], mid_ring[k]))
        bm.faces.new((mid_ring[k], mid_ring[kn], shoulder_ring[kn], shoulder_ring[k]))
        bm.faces.new((shoulder_ring[k], shoulder_ring[kn], tip))
    bm.faces.new(list(reversed(base_ring)))

    return new_mesh_object(name, bm, mat=mat, smooth=False, parent=parent, location=location, rotation=rotation)


def build_aurora_crystal():
    """
    Carved octagonal ancient mossy stone pedestal + 7 faceted hexagonal Aurora
    crystal spires (Mat_AuroraCrystal) + floating energy ring fragment.
    """
    clear_scene()

    mat_stone = make_pbr_material("Mat_CrystalPlinth", (0.27, 0.29, 0.27), metallic=0.06, roughness=0.90)
    mat_stone_dark = make_pbr_material("Mat_PedestalRune", (0.16, 0.22, 0.21), metallic=0.15, roughness=0.78)
    mat_moss = make_pbr_material("Mat_PedestalMoss", (0.18, 0.34, 0.16), metallic=0.0, roughness=0.92)
    mat_crystal = make_pbr_material(
        "Mat_AuroraCrystal",
        (0.28, 0.96, 0.86),
        metallic=0.16,
        roughness=0.10,
        coat=1.0,
        coat_roughness=0.05,
        emission=(0.12, 0.92, 0.80),
        emission_strength=3.2,
    )
    mat_core = make_pbr_material(
        "Mat_AuroraCore",
        (0.70, 1.0, 0.96),
        metallic=0.0,
        roughness=0.08,
        emission=(0.45, 1.0, 0.94),
        emission_strength=5.5,
    )

    root = bpy.data.objects.new("AuroraArtifact", None)
    bpy.context.collection.objects.link(root)

    # Carved octagonal ancient stone pedestal (3 stepped tiers)
    create_cylinder("PedestalBase", 0.78, 0.16, (0, 0, 0.08), vertices=8, mat=mat_stone, bevel=0.025, smooth=False, parent=root)
    create_cylinder("PedestalMid", 0.64, 0.18, (0, 0, 0.24), vertices=8, mat=mat_stone_dark, bevel=0.02, smooth=False, parent=root)
    create_cylinder("PedestalCap", 0.56, 0.12, (0, 0, 0.38), vertices=8, mat=mat_stone, bevel=0.02, smooth=False, parent=root)

    # Carved octagonal corner buttresses & glowing inlaid rune pips
    for k in range(8):
        ang = (k / 8.0) * math.tau + math.pi / 8.0
        bx = math.cos(ang) * 0.66
        by = math.sin(ang) * 0.66
        create_box(
            f"PedestalButtress_{k}",
            (0.14, 0.12, 0.26),
            (bx, by, 0.19),
            rotation=(0, 0, ang),
            mat=mat_stone,
            bevel=0.015,
            smooth=False,
            parent=root,
        )
        # Subtle glowing rune inlay on alternating faces
        if k % 2 == 0:
            rx = math.cos(ang) * 0.60
            ry = math.sin(ang) * 0.60
            create_box(
                f"RuneInlay_{k}",
                (0.03, 0.11, 0.08),
                (rx, ry, 0.24),
                rotation=(0, 0, ang),
                mat=mat_core,
                bevel=0.004,
                smooth=False,
                parent=root,
            )

    # Organic mossy stone patches hugging pedestal ledges
    rng = random.Random(7741)
    for m in range(6):
        ang = (m / 6.0) * math.tau + rng.uniform(-0.25, 0.25)
        dist = rng.uniform(0.46, 0.66)
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=2, radius=1.0)
        for v in bm.verts:
            n = 1.0 + 0.25 * math.sin(v.co.x * 4.5 + m) * math.cos(v.co.y * 4.1)
            v.co = Vector((v.co.x * 0.18 * n, v.co.y * 0.14 * n, max(-0.02, v.co.z * 0.055 * n)))
        new_mesh_object(
            f"PedestalMoss_{m}",
            bm,
            mat=mat_moss,
            smooth=True,
            parent=root,
            location=(math.cos(ang) * dist, math.sin(ang) * dist, 0.16 if dist > 0.58 else 0.42),
            rotation=(0, 0, ang),
        )

    # 7 faceted hexagonal Aurora crystal spires
    spire_specs = [
        # (loc, rot_deg, radius, height)
        ((0.0, 0.0, 0.36), (3, -4, 15), 0.22, 1.72),        # 0: Central main spire
        ((0.24, 0.12, 0.34), (16, -22, 42), 0.13, 1.16),    # 1: Secondary spire NE
        ((-0.24, 0.15, 0.34), (18, 20, -35), 0.125, 1.08),  # 2: Secondary spire NW
        ((0.10, -0.25, 0.34), (-22, -12, 80), 0.115, 0.96), # 3: Secondary spire S
        ((-0.20, -0.20, 0.33), (-19, 24, -65), 0.105, 0.86),# 4: Secondary spire SW
        ((0.34, -0.08, 0.30), (-10, -34, 12), 0.085, 0.68), # 5: Outer accent shard E
        ((-0.06, 0.32, 0.30), (32, 8, 110), 0.082, 0.64),   # 6: Outer accent shard N
    ]
    for idx, (loc, (rx, ry, rz), rad, h) in enumerate(spire_specs):
        make_hex_crystal(
            f"AuroraSpire_{idx}",
            rad,
            h,
            loc,
            (math.radians(rx), math.radians(ry), math.radians(rz)),
            mat_crystal,
            root,
        )

    # Inner emissive crystal core inside central spire
    make_hex_crystal(
        "AuroraCoreInner",
        0.09,
        1.15,
        (0.0, 0.0, 0.56),
        (math.radians(3), math.radians(-4), math.radians(15)),
        mat_core,
        root,
    )

    # Floating energy ring fragment (3 broken glowing arc segments + 2 tiny floating shards)
    ring_tilt = Euler((math.radians(22), math.radians(-16), math.radians(18)), "XYZ").to_matrix()
    ring_center = Vector((0.0, 0.0, 1.38))
    arc_spans = [(0.15, 2.05), (2.55, 4.15), (4.70, 5.85)]
    for a_idx, (a0, a1) in enumerate(arc_spans):
        segs = 10
        pts = []
        rads = []
        for s in range(segs + 1):
            t = s / segs
            ang = a0 + (a1 - a0) * t
            local_p = Vector((math.cos(ang) * 0.52, math.sin(ang) * 0.52, 0.0))
            pts.append(ring_center + ring_tilt @ local_p)
            # Taper tips of each fractured energy arc
            taper = math.sin(t * math.pi)
            rads.append(0.014 + 0.022 * (taper ** 0.5))
        create_curved_tube(
            f"FloatingEnergyArc_{a_idx}",
            pts,
            rads,
            vertices=6,
            cap_ends=True,
            mat=mat_core if a_idx == 0 else mat_crystal,
            smooth=False,
            parent=root,
        )

    # Small hovering micro-shards near ring gaps
    for s_idx, ang in enumerate((2.30, 4.42)):
        local_p = Vector((math.cos(ang) * 0.54, math.sin(ang) * 0.54, 0.04 * (1 if s_idx == 0 else -1)))
        pos = ring_center + ring_tilt @ local_p
        make_hex_crystal(
            f"FloatingMicroShard_{s_idx}",
            0.032,
            0.16,
            pos,
            (math.radians(25 * (s_idx + 1)), math.radians(-30), ang),
            mat_core,
            root,
        )

    ground_root(root, 0.0)
    return export_glb(os.path.join(OUT_DIR, "aurora_crystal.glb"))


# ---------------------------------------------------------------------------
# 3. SUPPLY CACHE (supply_cache.glb)
# ---------------------------------------------------------------------------

def build_supply_cache():
    """
    Rugged military/expedition pelican supply crate with reinforced ribs,
    metal latches (Mat_Chrome), carry handles, glowing telemetry strip
    (Mat_CacheAccent, emissive amber), strapped red fuel jerrycan on top,
    and folding radio antenna.
    """
    clear_scene()

    mat_body = make_pbr_material("Mat_CacheBody", (0.28, 0.34, 0.24), metallic=0.18, roughness=0.66)
    mat_lid = make_pbr_material("Mat_CacheLid", (0.16, 0.20, 0.17), metallic=0.28, roughness=0.58)
    mat_rubber = make_pbr_material("Mat_CacheRubber", (0.07, 0.08, 0.08), metallic=0.05, roughness=0.88)
    mat_chrome = make_pbr_material("Mat_Chrome", (0.86, 0.89, 0.92), metallic=0.96, roughness=0.14)
    mat_accent = make_pbr_material(
        "Mat_CacheAccent",
        (0.95, 0.72, 0.24),
        metallic=0.05,
        roughness=0.22,
        emission=(1.0, 0.62, 0.14),
        emission_strength=3.0,
    )
    mat_jerry = make_pbr_material("Mat_JerryCan", (0.68, 0.11, 0.09), metallic=0.22, roughness=0.42, coat=0.35)
    mat_strap = make_pbr_material("Mat_TieStrap", (0.14, 0.13, 0.11), metallic=0.0, roughness=0.90)

    root = bpy.data.objects.new("SupplyCache", None)
    bpy.context.collection.objects.link(root)

    # Bottom rubber skids (grounded at z = 0)
    for sx in (-0.84, 0.0, 0.84):
        create_box(f"Skid_{sx:.2f}", (0.20, 1.18, 0.06), (sx, 0, 0.03), mat=mat_rubber, bevel=0.012, parent=root)

    # Main pelican crate body
    create_box("CrateBody", (2.06, 1.20, 0.86), (0, 0, 0.49), mat=mat_body, bevel=0.05, parent=root)

    # Reinforced vertical structural ribs (front & back)
    for rx in (-0.78, -0.46, -0.14, 0.14, 0.46, 0.78):
        for sy in (-1, 1):
            create_box(
                f"SideRib_{rx:.2f}_{sy}",
                (0.08, 0.06, 0.78),
                (rx, sy * 0.61, 0.49),
                mat=mat_body,
                bevel=0.015,
                parent=root,
            )

    # Reinforced end ribs (left & right)
    for ry in (-0.36, 0.0, 0.36):
        for sx in (-1, 1):
            create_box(
                f"EndRib_{ry:.2f}_{sx}",
                (0.06, 0.08, 0.78),
                (sx * 1.04, ry, 0.49),
                mat=mat_body,
                bevel=0.015,
                parent=root,
            )

    # Corner bumper guards
    for sx in (-1, 1):
        for sy in (-1, 1):
            create_box(
                f"CornerGuard_{sx}_{sy}",
                (0.18, 0.18, 0.90),
                (sx * 0.98, sy * 0.55, 0.50),
                mat=mat_rubber,
                bevel=0.025,
                parent=root,
            )

    # Seal gasket seam + overhanging rugged lid
    create_box("GasketSeam", (2.10, 1.24, 0.05), (0, 0, 0.93), mat=mat_rubber, bevel=0.01, parent=root)
    create_box("CrateLid", (2.16, 1.30, 0.18), (0, 0, 1.04), mat=mat_lid, bevel=0.04, parent=root)
    # Lid reinforcement ribs on top
    for rx in (-0.72, -0.24, 0.24, 0.72):
        create_box(f"LidRib_{rx:.2f}", (0.10, 1.18, 0.04), (rx, 0, 1.14), mat=mat_lid, bevel=0.01, parent=root)

    # 4 Chrome metal clasp latches (2 front, 2 back)
    for sy in (-1, 1):
        for lx in (-0.62, 0.62):
            create_box(f"LatchPlate_{sy}_{lx:.2f}", (0.14, 0.05, 0.24), (lx, sy * 0.645, 0.92), mat=mat_chrome, bevel=0.01, parent=root)
            create_box(f"LatchLever_{sy}_{lx:.2f}", (0.10, 0.045, 0.14), (lx, sy * 0.675, 0.87), mat=mat_chrome, bevel=0.008, parent=root)

    # Spring-loaded side carry handles (left & right)
    for sx in (-1, 1):
        create_box(f"HandleBracket_{sx}", (0.04, 0.44, 0.12), (sx * 1.06, 0, 0.62), mat=mat_chrome, bevel=0.008, parent=root)
        create_tube(f"HandleBarL_{sx}", (sx * 1.07, -0.18, 0.62), (sx * 1.15, -0.18, 0.48), 0.018, mat=mat_chrome, vertices=10, parent=root)
        create_tube(f"HandleBarR_{sx}", (sx * 1.07, 0.18, 0.62), (sx * 1.15, 0.18, 0.48), 0.018, mat=mat_chrome, vertices=10, parent=root)
        create_tube(f"HandleGrip_{sx}", (sx * 1.15, -0.19, 0.48), (sx * 1.15, 0.19, 0.48), 0.026, mat=mat_rubber, vertices=12, parent=root)

    # Glowing telemetry strip on front & back (-Y and +Y) in protective bezel
    for sy in (-1, 1):
        create_box(f"TelemetryBezel_{sy}", (1.06, 0.06, 0.16), (0, sy * 0.625, 0.72), mat=mat_lid, bevel=0.012, parent=root)
        create_box(f"TelemetryStrip_{sy}", (0.94, 0.035, 0.075), (0, sy * 0.652, 0.72), mat=mat_accent, bevel=0.006, parent=root)
        for dx in (-0.34, 0.0, 0.34):
            create_cylinder(
                f"TelemetryLED_{sy}_{dx:.2f}",
                0.018,
                0.025,
                (dx, sy * 0.655, 0.775),
                rotation=(math.radians(90), 0, 0),
                vertices=10,
                mat=mat_accent,
                parent=root,
            )

    # Strapped red fuel jerrycan resting on top-left of lid
    jc_x, jc_y, jc_z = -0.50, 0.04, 1.38
    create_box("JerryCanBody", (0.48, 0.28, 0.44), (jc_x, jc_y, jc_z), mat=mat_jerry, bevel=0.035, parent=root)
    # Molded X-indents / reinforcement bars on jerrycan sides
    for sy in (-1, 1):
        create_box(
            f"JerryRibA_{sy}",
            (0.30, 0.025, 0.035),
            (jc_x, jc_y + sy * 0.145, jc_z),
            rotation=(0, math.radians(36), 0),
            mat=mat_jerry,
            bevel=0.005,
            parent=root,
        )
        create_box(
            f"JerryRibB_{sy}",
            (0.30, 0.025, 0.035),
            (jc_x, jc_y + sy * 0.145, jc_z),
            rotation=(0, math.radians(-36), 0),
            mat=mat_jerry,
            bevel=0.005,
            parent=root,
        )
    # Jerrycan carry handle & cap
    create_box("JerryHandleTop", (0.32, 0.06, 0.04), (jc_x - 0.04, jc_y, jc_z + 0.26), mat=mat_jerry, bevel=0.01, parent=root)
    for dx in (-0.16, 0.08):
        create_box(f"JerryHandlePost_{dx:.2f}", (0.045, 0.06, 0.08), (jc_x + dx, jc_y, jc_z + 0.22), mat=mat_jerry, bevel=0.008, parent=root)
    create_cylinder("JerrySpout", 0.045, 0.09, (jc_x + 0.16, jc_y, jc_z + 0.24), rotation=(0, math.radians(18), 0), vertices=12, mat=mat_chrome, parent=root)
    create_cylinder("JerryCap", 0.052, 0.045, (jc_x + 0.175, jc_y, jc_z + 0.285), rotation=(0, math.radians(18), 0), vertices=12, mat=mat_rubber, parent=root)

    # Tie-down straps over the jerrycan with chrome buckles
    for sx in (-0.12, 0.12):
        # Vertical strap sides
        for sy in (-1, 1):
            create_box(
                f"StrapSide_{sx:.2f}_{sy}",
                (0.048, 0.018, 0.48),
                (jc_x + sx, jc_y + sy * 0.155, jc_z - 0.01),
                mat=mat_strap,
                bevel=0.003,
                parent=root,
            )
        # Top strap segment
        create_box(f"StrapTop_{sx:.2f}", (0.048, 0.33, 0.018), (jc_x + sx, jc_y, jc_z + 0.225), mat=mat_strap, bevel=0.003, parent=root)
        # Chrome tension buckle
        create_box(f"StrapBuckle_{sx:.2f}", (0.068, 0.032, 0.065), (jc_x + sx, jc_y - 0.165, jc_z + 0.02), mat=mat_chrome, bevel=0.006, parent=root)

    # Folding radio antenna mounted to right-rear corner of lid
    ant_x, ant_y = 0.86, 0.44
    create_box("AntennaMount", (0.16, 0.16, 0.10), (ant_x, ant_y, 1.18), mat=mat_lid, bevel=0.015, parent=root)
    create_cylinder("AntennaKnuckle", 0.042, 0.09, (ant_x, ant_y, 1.26), rotation=(math.radians(90), 0, 0), vertices=12, mat=mat_chrome, parent=root)
    # Lower sturdy mast segment
    create_tube("AntennaMastLower", (ant_x, ant_y, 1.26), (ant_x + 0.06, ant_y + 0.04, 1.92), 0.022, 0.015, mat=mat_rubber, vertices=10, parent=root)
    # Chrome telescoping collar + upper whip
    create_cylinder("AntennaCollar", 0.022, 0.06, (ant_x + 0.06, ant_y + 0.04, 1.92), rotation=(math.radians(-4), math.radians(5), 0), vertices=10, mat=mat_chrome, parent=root)
    create_tube("AntennaWhipUpper", (ant_x + 0.06, ant_y + 0.04, 1.94), (ant_x + 0.14, ant_y + 0.10, 2.68), 0.011, 0.006, mat=mat_chrome, vertices=8, parent=root)
    # Glowing amber beacon tip
    bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=0.032, location=(ant_x + 0.14, ant_y + 0.10, 2.70))
    tip = bpy.context.active_object
    tip.name = "AntennaBeaconTip"
    set_shading(tip, True)
    assign_mat(tip, mat_accent)
    tip.parent = root

    ground_root(root, 0.0)
    return export_glb(os.path.join(OUT_DIR, "supply_cache.glb"))


# ---------------------------------------------------------------------------
# 4. CAMPFIRE (campfire.glb)
# ---------------------------------------------------------------------------

def build_campfire():
    """
    Ring of 10 sculpted river stones, bed of glowing red-orange embers
    (Mat_Embers), stacked split charred logs with bark detail, and iron tripod
    standing over the fire.
    """
    clear_scene()

    mat_stone = make_pbr_material("Mat_RiverStone", (0.34, 0.33, 0.31), metallic=0.04, roughness=0.88)
    mat_ash = make_pbr_material("Mat_AshBed", (0.11, 0.10, 0.10), metallic=0.0, roughness=0.96)
    mat_embers = make_pbr_material(
        "Mat_Embers",
        (0.95, 0.24, 0.04),
        metallic=0.0,
        roughness=0.55,
        emission=(1.0, 0.26, 0.03),
        emission_strength=4.5,
    )
    mat_bark = make_pbr_material("Mat_CharredBark", (0.18, 0.12, 0.08), metallic=0.0, roughness=0.94)
    mat_split = make_pbr_material("Mat_SplitWood", (0.42, 0.27, 0.15), metallic=0.0, roughness=0.86)
    mat_char = make_pbr_material("Mat_CharredTip", (0.05, 0.045, 0.045), metallic=0.05, roughness=0.95)
    mat_iron = make_pbr_material("Mat_IronTripod", (0.13, 0.13, 0.14), metallic=0.82, roughness=0.56)

    root = bpy.data.objects.new("Campfire", None)
    bpy.context.collection.objects.link(root)

    rng = random.Random(9042)

    # Ring of 10 sculpted river stones
    stone_count = 10
    ring_radius = 0.84
    for i in range(stone_count):
        ang = (i / stone_count) * math.tau + rng.uniform(-0.08, 0.08)
        r = ring_radius + rng.uniform(-0.05, 0.05)
        sx = rng.uniform(0.22, 0.30)
        sy = rng.uniform(0.18, 0.25)
        sz = rng.uniform(0.15, 0.23)

        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=3, radius=1.0)
        ph = rng.uniform(0, math.tau)
        for v in bm.verts:
            p = v.co
            n = (
                1.0
                + 0.16 * math.sin(p.x * 3.1 + ph) * math.cos(p.y * 2.8 - ph)
                + 0.08 * math.sin(p.z * 5.2 + p.x * 4.4)
            )
            vx, vy, vz = p.x * sx * n, p.y * sy * n, p.z * sz * n
            if vz < -sz * 0.45:
                vz = -sz * 0.45  # flat seated base
            v.co = Vector((vx, vy, vz + sz * 0.45))

        new_mesh_object(
            f"RiverStone_{i}",
            bm,
            mat=mat_stone,
            smooth=True,
            parent=root,
            location=(math.cos(ang) * r, math.sin(ang) * r, 0.0),
            rotation=(0, 0, ang + rng.uniform(-0.5, 0.5)),
        )

    # Central ash & char mound
    bm_ash = bmesh.new()
    bmesh.ops.create_icosphere(bm_ash, subdivisions=3, radius=1.0)
    for v in bm_ash.verts:
        p = v.co
        if p.z < 0:
            v.co = Vector((p.x * 0.72, p.y * 0.72, 0.0))
        else:
            bump = 1.0 + 0.18 * math.sin(p.x * 7.0) * math.cos(p.y * 6.5)
            v.co = Vector((p.x * 0.72, p.y * 0.72, p.z * 0.14 * bump))
    new_mesh_object("AshMound", bm_ash, mat=mat_ash, smooth=True, parent=root)

    # Glowing red-orange ember bed core + 18 sculpted glowing coal chunks
    bm_emb = bmesh.new()
    bmesh.ops.create_icosphere(bm_emb, subdivisions=3, radius=1.0)
    for v in bm_emb.verts:
        p = v.co
        if p.z < 0:
            v.co = Vector((p.x * 0.48, p.y * 0.48, 0.02))
        else:
            crackle = 1.0 + 0.28 * math.sin(p.x * 11.0 + p.y * 9.0)
            v.co = Vector((p.x * 0.48, p.y * 0.48, 0.02 + p.z * 0.135 * crackle))
    new_mesh_object("EmberBed", bm_emb, mat=mat_embers, smooth=False, parent=root)

    for c in range(18):
        ang = rng.uniform(0, math.tau)
        dist = rng.uniform(0.05, 0.52)
        cr = rng.uniform(0.038, 0.075)
        bm_c = bmesh.new()
        bmesh.ops.create_icosphere(bm_c, subdivisions=1, radius=cr)
        for v in bm_c.verts:
            v.co.x *= rng.uniform(0.8, 1.35)
            v.co.y *= rng.uniform(0.8, 1.35)
            v.co.z *= rng.uniform(0.55, 0.95)
        new_mesh_object(
            f"EmberCoal_{c}",
            bm_c,
            mat=mat_embers if c % 3 != 0 else mat_char,
            smooth=False,
            parent=root,
            location=(math.cos(ang) * dist, math.sin(ang) * dist, 0.12 + (1.0 - dist / 0.55) * 0.05),
            rotation=(rng.uniform(0, 3), rng.uniform(0, 3), rng.uniform(0, 3)),
        )

    # Stacked split charred logs with furrowed bark detail (6 logs in teepee/crisscross lay)
    for i in range(6):
        ang = (i / 6.0) * math.tau + rng.uniform(-0.14, 0.14)
        log_len = rng.uniform(0.92, 1.15)
        log_rad = rng.uniform(0.085, 0.115)
        tilt = rng.uniform(0.24, 0.42)

        # Build half-split fluted log in local space along +Z (0 .. log_len)
        bm_l = bmesh.new()
        rings = 7
        segs = 10
        ring_verts = []
        for r_i in range(rings):
            t = r_i / (rings - 1)
            z = t * log_len
            taper = 1.0 - 0.16 * t
            rv = []
            for s_i in range(segs):
                # Half-round bark arc + flat split bottom chord
                u = s_i / (segs - 1)
                a = u * math.pi  # 0 to pi
                flute = 1.0 + 0.12 * math.sin(a * 7.0 + i * 2.1 + t * 3.0)
                x = math.cos(a) * log_rad * taper * flute
                y = math.sin(a) * log_rad * taper * flute
                rv.append(bm_l.verts.new((x, y, z)))
            ring_verts.append(rv)

        for r_i in range(rings - 1):
            r0, r1 = ring_verts[r_i], ring_verts[r_i + 1]
            for s_i in range(segs - 1):
                bm_l.faces.new((r0[s_i], r0[s_i + 1], r1[s_i + 1], r1[s_i]))
            # Flat split face closing chord
            bm_l.faces.new((r0[segs - 1], r0[0], r1[0], r1[segs - 1]))
        bm_l.faces.new(list(reversed(ring_verts[0])))
        bm_l.faces.new(ring_verts[-1])

        outer_r = 0.68
        base_pos = Vector((math.cos(ang) * outer_r, math.sin(ang) * outer_r, 0.10))
        tip_pos = Vector((math.cos(ang + math.pi) * 0.12, math.sin(ang + math.pi) * 0.12, 0.10 + math.sin(tilt) * log_len))
        direction = (tip_pos - base_pos).normalized()
        rot = direction.to_track_quat("Z", "Y").to_euler()

        log_obj = new_mesh_object(
            f"FireLog_{i}",
            bm_l,
            mat=mat_bark if i % 2 == 0 else mat_split,
            smooth=False,
            parent=root,
            location=base_pos,
            rotation=rot,
        )
        # Charred inner end cap accent
        char_tip = create_cylinder(
            f"FireLogChar_{i}",
            log_rad * 0.72,
            0.18,
            base_pos + direction * (log_len * 0.88),
            rotation=rot,
            vertices=8,
            mat=mat_char,
            smooth=False,
            parent=root,
        )

    # Iron tripod over the fire (3 forged legs + apex collar + hanging hook chain)
    apex = Vector((0.0, 0.0, 1.72))
    tripod_r = 1.08
    for leg_i in range(3):
        ang = (leg_i / 3.0) * math.tau + 0.35
        foot = Vector((math.cos(ang) * tripod_r, math.sin(ang) * tripod_r, 0.0))
        # Extend leg slightly past apex for crossed-tripod silhouette
        top_ext = apex + (apex - foot).normalized() * 0.16
        create_tube(f"TripodLeg_{leg_i}", foot, top_ext, 0.026, 0.020, mat=mat_iron, vertices=10, parent=root)
        # Forged foot pad
        create_cylinder(f"TripodFoot_{leg_i}", 0.042, 0.03, (foot.x, foot.y, 0.015), vertices=8, mat=mat_iron, parent=root)

    # Apex forged iron ring collar
    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.068, minor_radius=0.018, major_segments=16, minor_segments=8, location=apex
    )
    collar = bpy.context.active_object
    collar.name = "TripodApexRing"
    set_shading(collar, True)
    assign_mat(collar, mat_iron)
    collar.parent = root

    # Short hanging chain links + pot hook suspended above fire
    for lk in range(5):
        z = apex.z - 0.08 - lk * 0.075
        bpy.ops.mesh.primitive_torus_add(
            major_radius=0.028,
            minor_radius=0.008,
            major_segments=12,
            minor_segments=6,
            location=(0, 0, z),
            rotation=(math.radians(90), 0, math.radians(90 if lk % 2 else 0)),
        )
        link = bpy.context.active_object
        link.name = f"ChainLink_{lk}"
        set_shading(link, True)
        assign_mat(link, mat_iron)
        link.parent = root

    # S-hook at end of chain
    hook_pts = [
        (0.0, 0.0, apex.z - 0.44),
        (0.03, 0.0, apex.z - 0.50),
        (0.0, 0.0, apex.z - 0.56),
        (-0.04, 0.0, apex.z - 0.59),
        (-0.055, 0.0, apex.z - 0.54),
    ]
    create_curved_tube("PotHook", hook_pts, [0.009] * len(hook_pts), vertices=8, mat=mat_iron, parent=root)

    ground_root(root, 0.0)
    return export_glb(os.path.join(OUT_DIR, "campfire.glb"))


# ---------------------------------------------------------------------------
# 5. BERRY BUSH (berry_bush.glb)
# ---------------------------------------------------------------------------

def build_berry_bush():
    """
    Organic branching woody stem base + multi-layered sculpted leafy foliage
    clusters (Mat_BerryLeaf) studded with glossy ruby-red wild berries (Mat_Berry).
    """
    clear_scene()

    mat_stem = make_pbr_material("Mat_WoodBark", (0.28, 0.19, 0.12), metallic=0.0, roughness=0.92)
    mat_leaf = make_pbr_material("Mat_BerryLeaf", (0.14, 0.34, 0.13), metallic=0.0, roughness=0.78)
    mat_leaf_bright = make_pbr_material("Mat_BerryLeafTip", (0.20, 0.44, 0.16), metallic=0.0, roughness=0.74)
    mat_berry = make_pbr_material(
        "Mat_Berry",
        (0.76, 0.06, 0.14),
        metallic=0.04,
        roughness=0.16,
        coat=0.95,
        coat_roughness=0.06,
        emission=(0.24, 0.02, 0.05),
        emission_strength=0.45,
    )

    root = bpy.data.objects.new("BerryBush", None)
    bpy.context.collection.objects.link(root)

    rng = random.Random(5150)

    # Gnarled woody root base + 6 curving main branches
    trunk_pts = [(0, 0, 0.0), (0.02, -0.01, 0.14), (0.0, 0.02, 0.28)]
    create_curved_tube("BushStemRoot", trunk_pts, [0.13, 0.095, 0.075], vertices=9, mat=mat_stem, parent=root)

    branch_tips = []
    for b in range(6):
        ang = (b / 6.0) * math.tau + rng.uniform(-0.22, 0.22)
        spread = rng.uniform(0.36, 0.56)
        height = rng.uniform(0.58, 0.88)
        pts = [
            (0.0, 0.0, 0.14),
            (math.cos(ang) * spread * 0.45, math.sin(ang) * spread * 0.45, height * 0.52),
            (math.cos(ang + 0.18) * spread, math.sin(ang + 0.18) * spread, height),
        ]
        create_curved_tube(f"BushBranch_{b}", pts, [0.055, 0.036, 0.018], vertices=7, mat=mat_stem, parent=root)
        branch_tips.append(Vector(pts[-1]))

    # Multi-layered sculpted leafy foliage clusters (organic lobed bmesh clusters)
    cluster_specs = [
        # (center, radius_xyz, mat_is_bright)
        ((0.0, 0.0, 0.72), (0.58, 0.56, 0.46), False),
        ((0.02, -0.04, 0.96), (0.42, 0.40, 0.32), True),
        ((0.46, 0.14, 0.54), (0.42, 0.38, 0.34), False),
        ((-0.44, 0.20, 0.52), (0.40, 0.40, 0.32), False),
        ((0.12, -0.46, 0.50), (0.38, 0.38, 0.32), False),
        ((-0.24, -0.38, 0.56), (0.36, 0.34, 0.30), True),
        ((0.28, 0.38, 0.62), (0.36, 0.36, 0.30), True),
        ((-0.34, -0.08, 0.76), (0.34, 0.32, 0.28), True),
        ((0.30, -0.22, 0.74), (0.32, 0.34, 0.26), False),
    ]

    berry_anchors = []
    for c_idx, (center, (rx, ry, rz), is_bright) in enumerate(cluster_specs):
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=3, radius=1.0)
        ph = rng.uniform(0, math.tau)
        for v in bm.verts:
            p = v.co
            # Multi-lobe leafy tuft displacement
            lobe = (
                1.0
                + 0.22 * math.sin(p.x * 4.8 + ph) * math.cos(p.y * 4.4 - ph)
                + 0.14 * math.sin(p.z * 6.2 + p.x * 5.0)
                + 0.08 * math.cos(p.x * 9.5 - p.y * 8.7 + p.z * 7.3)
            )
            v.co = Vector((p.x * rx * lobe, p.y * ry * lobe, p.z * rz * lobe))

        obj = new_mesh_object(
            f"FoliageCluster_{c_idx}",
            bm,
            mat=mat_leaf_bright if is_bright else mat_leaf,
            smooth=False,  # crisp stylized leafy facets
            parent=root,
            location=center,
        )

        # Sample outer surface points on each cluster for natural berry placement
        for _ in range(4):
            theta = rng.uniform(0, math.tau)
            phi = rng.uniform(0.15, 1.35)
            surf = Vector((
                center[0] + math.sin(phi) * math.cos(theta) * rx * 1.02,
                center[1] + math.sin(phi) * math.sin(theta) * ry * 1.02,
                center[2] + math.cos(phi) * rz * 1.02,
            ))
            if surf.z > 0.32:
                berry_anchors.append(surf)

    # Sculpted outer leaf sprigs radiating from canopy for organic silhouette
    for lf in range(22):
        ang = (lf / 22.0) * math.tau + rng.uniform(-0.12, 0.12)
        elev = rng.uniform(0.35, 1.02)
        dist = 0.45 + 0.32 * (1.0 - abs(elev - 0.62))
        bm_leaf = bmesh.new()
        v0 = bm_leaf.verts.new((0.0, 0.0, 0.0))
        v1 = bm_leaf.verts.new((-0.075, 0.08, 0.02))
        v2 = bm_leaf.verts.new((0.0, 0.20, -0.015))
        v3 = bm_leaf.verts.new((0.075, 0.08, 0.02))
        v_mid = bm_leaf.verts.new((0.0, 0.09, 0.032))
        bm_leaf.faces.new((v0, v1, v_mid))
        bm_leaf.faces.new((v1, v2, v_mid))
        bm_leaf.faces.new((v2, v3, v_mid))
        bm_leaf.faces.new((v3, v0, v_mid))
        new_mesh_object(
            f"LeafSprig_{lf}",
            bm_leaf,
            mat=mat_leaf_bright if lf % 2 == 0 else mat_leaf,
            smooth=False,
            parent=root,
            location=(math.cos(ang) * dist, math.sin(ang) * dist, elev),
            rotation=(rng.uniform(-0.35, 0.35), rng.uniform(-0.25, 0.25), ang - math.pi / 2),
        )

    # Glossy ruby-red wild berries clustered in groups of 2-3 (all merged into one clean mesh)
    bm_berries = bmesh.new()
    for anchor in berry_anchors[:14]:
        count_in_cluster = rng.choice((2, 3))
        for k in range(count_in_cluster):
            offset = Vector((rng.uniform(-0.065, 0.065), rng.uniform(-0.065, 0.065), rng.uniform(-0.05, 0.05)))
            rad = rng.uniform(0.044, 0.062)
            mat_loc = Matrix.Translation(anchor + offset)
            bmesh.ops.create_icosphere(bm_berries, subdivisions=2, radius=rad, matrix=mat_loc)
    new_mesh_object("WildBerries", bm_berries, mat=mat_berry, smooth=True, parent=root)

    ground_root(root, 0.0)
    return export_glb(os.path.join(OUT_DIR, "berry_bush.glb"))


# ---------------------------------------------------------------------------
# 6. FALLEN LOG (fallen_log.glb)
# ---------------------------------------------------------------------------

def build_fallen_log():
    """
    Organic curved fallen tree trunk with fluted bark ridges, hollow/cut end
    grain rings, broken side branches, and shelf mushrooms/moss patches.
    """
    clear_scene()

    mat_bark = make_pbr_material("Mat_LogBark", (0.28, 0.20, 0.13), metallic=0.0, roughness=0.94)
    mat_heart = make_pbr_material("Mat_EndGrain", (0.56, 0.42, 0.26), metallic=0.0, roughness=0.86)
    mat_ring_dark = make_pbr_material("Mat_EndGrainRing", (0.34, 0.23, 0.13), metallic=0.0, roughness=0.90)
    mat_hollow = make_pbr_material("Mat_LogHollow", (0.09, 0.065, 0.045), metallic=0.0, roughness=0.96)
    mat_moss = make_pbr_material("Mat_LogMoss", (0.19, 0.36, 0.15), metallic=0.0, roughness=0.92)
    mat_shroom = make_pbr_material("Mat_ShelfMushroom", (0.76, 0.64, 0.44), metallic=0.0, roughness=0.72)

    root = bpy.data.objects.new("FallenLog", None)
    bpy.context.collection.objects.link(root)

    # Organic curved trunk centerline along X (-1.45 .. +1.40)
    n_seg = 18
    pts = []
    rads = []
    for i in range(n_seg):
        u = i / (n_seg - 1)
        x = -1.45 + u * 2.85
        y = math.sin(u * math.pi * 1.15) * 0.22 - 0.06
        # Slight root flare at u=0, gentle taper toward u=1
        r = 0.35 * (1.0 - 0.26 * u) + (0.07 * ((1.0 - u) ** 4))
        z = r * 0.92 + math.sin(u * math.pi) * 0.04
        pts.append(Vector((x, y, z)))
        rads.append(r)

    def bark_flute(u, ang, r, p, radial):
        # Deep longitudinal bark ridges + subtle knot bumps
        ridge = math.sin(ang * 11.0 + u * 4.5) * 0.075 + math.cos(ang * 19.0 - u * 7.0) * 0.032
        knot = 0.055 * math.exp(-((u - 0.38) ** 2) * 45.0) * max(0.0, math.cos(ang - 0.7))
        return r * (1.0 + ridge + knot)

    # Build trunk shell with open ends so we can sculpt clean cut end-grain on +X and hollow cavity on -X
    create_curved_tube(
        "FallenTrunkBark",
        pts,
        rads,
        vertices=22,
        cap_ends=False,
        mat=mat_bark,
        smooth=True,
        parent=root,
        noise_fn=bark_flute,
    )

    # Clean cut end grain with concentric growth rings at +X end
    end_pos = pts[-1]
    end_dir = (pts[-1] - pts[-2]).normalized()
    end_rot = end_dir.to_track_quat("Z", "Y").to_euler()
    end_r = rads[-1] * 0.96
    create_cylinder("EndGrainBase", end_r, 0.04, end_pos, rotation=end_rot, vertices=18, mat=mat_heart, smooth=False, parent=root)
    for ring_i, frac in enumerate((0.76, 0.52, 0.28)):
        create_cylinder(
            f"EndGrainRing_{ring_i}",
            end_r * frac,
            0.046 + ring_i * 0.004,
            end_pos + end_dir * 0.003,
            rotation=end_rot,
            vertices=16,
            mat=mat_ring_dark if ring_i % 2 == 0 else mat_heart,
            smooth=False,
            parent=root,
        )

    # Hollow/splintered dark cavity at -X root end
    start_pos = pts[0]
    start_dir = (pts[0] - pts[1]).normalized()
    start_rot = start_dir.to_track_quat("Z", "Y").to_euler()
    start_r = rads[0]
    # Recessed hollow interior cylinder
    create_cylinder(
        "HollowInterior",
        start_r * 0.72,
        0.52,
        start_pos - start_dir * 0.24,
        rotation=start_rot,
        vertices=14,
        mat=mat_hollow,
        smooth=True,
        parent=root,
    )
    # Thick outer rim ring around the hollow opening
    bpy.ops.mesh.primitive_torus_add(
        major_radius=start_r * 0.84,
        minor_radius=start_r * 0.18,
        major_segments=18,
        minor_segments=8,
        location=start_pos,
        rotation=start_rot,
    )
    rim = bpy.context.active_object
    rim.name = "HollowBarkRim"
    set_shading(rim, False)
    assign_mat(rim, mat_bark)
    rim.parent = root

    # 3 Broken side branches with splintered tips
    branch_specs = [
        (
            [pts[5], pts[5] + Vector((0.22, 0.24, 0.26)), pts[5] + Vector((0.44, 0.42, 0.48))],
            [0.11, 0.078, 0.042],
        ),
        (
            [pts[11], pts[11] + Vector((-0.16, -0.22, 0.22)), pts[11] + Vector((-0.34, -0.36, 0.40))],
            [0.095, 0.065, 0.032],
        ),
        (
            [pts[14], pts[14] + Vector((0.14, 0.20, 0.14)), pts[14] + Vector((0.26, 0.34, 0.22))],
            [0.072, 0.048, 0.024],
        ),
    ]
    for b_idx, (b_pts, b_rads) in enumerate(branch_specs):
        create_curved_tube(f"BrokenBranch_{b_idx}", b_pts, b_rads, vertices=10, cap_ends=True, mat=mat_bark, smooth=False, parent=root)
        # Pale heartwood tip cap on broken branch
        b_dir = (b_pts[-1] - b_pts[-2]).normalized()
        create_cylinder(
            f"BranchBreakTip_{b_idx}",
            b_rads[-1] * 0.92,
            0.03,
            b_pts[-1],
            rotation=b_dir.to_track_quat("Z", "Y").to_euler(),
            vertices=8,
            mat=mat_heart,
            smooth=False,
            parent=root,
        )

    # Organic moss patches draped across the top of the fallen log
    rng = random.Random(31415)
    for m_idx, seg_i in enumerate((3, 7, 10, 14)):
        base = pts[seg_i]
        r = rads[seg_i]
        bm_m = bmesh.new()
        bmesh.ops.create_icosphere(bm_m, subdivisions=2, radius=1.0)
        for v in bm_m.verts:
            n = 1.0 + 0.22 * math.sin(v.co.x * 4.0 + m_idx) * math.cos(v.co.y * 5.0)
            v.co = Vector((v.co.x * 0.28 * n, v.co.y * 0.20 * n, v.co.z * 0.06 * n))
        new_mesh_object(
            f"LogMossPatch_{m_idx}",
            bm_m,
            mat=mat_moss,
            smooth=True,
            parent=root,
            location=(base.x, base.y + rng.uniform(-0.06, 0.06), base.z + r * 0.94),
            rotation=(rng.uniform(-0.2, 0.2), rng.uniform(-0.12, 0.12), rng.uniform(-0.4, 0.4)),
        )

    # Shelf mushrooms (bracket fungi) growing in tiered clusters along the trunk flank
    shroom_clusters = [
        (4, 1, 0.30, 0.0),
        (5, 1, 0.24, 0.08),
        (9, -1, 0.28, 0.04),
        (10, -1, 0.20, -0.05),
        (12, 1, 0.22, 0.02),
    ]
    for s_idx, (seg_i, side_y, z_off, x_off) in enumerate(shroom_clusters):
        base = pts[seg_i]
        r = rads[seg_i]
        for tier in range(2):
            rad_s = 0.11 - tier * 0.028
            bm_s = bmesh.new()
            bmesh.ops.create_icosphere(bm_s, subdivisions=2, radius=1.0)
            for v in bm_s.verts:
                # Flatten into semicircular shelf bracket fan
                wy = max(-0.15, v.co.y) * rad_s * 1.15
                wx = v.co.x * rad_s * 1.35
                wz = v.co.z * rad_s * 0.26
                if v.co.z > 0:
                    wz *= 1.3
                v.co = Vector((wx, wy * side_y, wz))
            new_mesh_object(
                f"ShelfMushroom_{s_idx}_{tier}",
                bm_s,
                mat=mat_shroom,
                smooth=True,
                parent=root,
                location=(base.x + x_off + tier * 0.07, base.y + side_y * (r * 0.92), base.z + z_off - 0.14 + tier * 0.065),
                rotation=(0.08 * side_y, 0.0, rng.uniform(-0.2, 0.2)),
            )

    ground_root(root, 0.0)
    return export_glb(os.path.join(OUT_DIR, "fallen_log.glb"))


# ---------------------------------------------------------------------------
# 7. SCRAP PILE (scrap_pile.glb)
# ---------------------------------------------------------------------------

def build_scrap_pile():
    """
    Weathered expedition salvage pile with bent corrugated metal sheet,
    rusted gear wheel, flanged steel pipe, broken solar frame, and metal toolbox
    showcasing Mat_RustSteel + Mat_Chrome specular contrast.
    """
    clear_scene()

    mat_rust = make_pbr_material("Mat_RustSteel", (0.34, 0.17, 0.10), metallic=0.68, roughness=0.84)
    mat_chrome = make_pbr_material("Mat_Chrome", (0.86, 0.89, 0.92), metallic=0.96, roughness=0.14)
    mat_dark = make_pbr_material("Mat_DarkSteel", (0.14, 0.17, 0.16), metallic=0.65, roughness=0.58)
    mat_toolbox = make_pbr_material("Mat_ToolboxRed", (0.52, 0.14, 0.11), metallic=0.45, roughness=0.62)
    mat_solar = make_pbr_material("Mat_SolarCell", (0.06, 0.14, 0.28), metallic=0.35, roughness=0.14, coat=0.9)

    root = bpy.data.objects.new("ScrapPile", None)
    bpy.context.collection.objects.link(root)

    # 1. Bent corrugated metal sheet (bmesh sinusoidal ribs + folded arch)
    bm_sheet = bmesh.new()
    nx, ny = 24, 14
    sheet_w, sheet_l = 1.38, 0.96
    thick = 0.022
    top_grid = []
    bot_grid = []
    for ix in range(nx + 1):
        u = ix / nx
        row_t, row_b = [], []
        for iy in range(ny + 1):
            v = iy / ny
            x = (u - 0.5) * sheet_w
            y = (v - 0.5) * sheet_l
            # Corrugated wave along X + bent fold along Y
            corr = math.sin(u * math.tau * 5.5) * 0.032
            bend = math.sin(v * math.pi) * 0.22 + (0.12 * (u - 0.5) * (v - 0.5))
            z = 0.05 + bend + corr
            row_t.append(bm_sheet.verts.new((x, y, z + thick * 0.5)))
            row_b.append(bm_sheet.verts.new((x, y, z - thick * 0.5)))
        top_grid.append(row_t)
        bot_grid.append(row_b)

    for ix in range(nx):
        for iy in range(ny):
            bm_sheet.faces.new((top_grid[ix][iy], top_grid[ix + 1][iy], top_grid[ix + 1][iy + 1], top_grid[ix][iy + 1]))
            bm_sheet.faces.new((bot_grid[ix][iy], bot_grid[ix][iy + 1], bot_grid[ix + 1][iy + 1], bot_grid[ix + 1][iy]))
    # Stitch perimeter edges
    for ix in range(nx):
        bm_sheet.faces.new((bot_grid[ix][0], bot_grid[ix + 1][0], top_grid[ix + 1][0], top_grid[ix][0]))
        bm_sheet.faces.new((top_grid[ix][ny], top_grid[ix + 1][ny], bot_grid[ix + 1][ny], bot_grid[ix][ny]))
    for iy in range(ny):
        bm_sheet.faces.new((top_grid[0][iy], top_grid[0][iy + 1], bot_grid[0][iy + 1], bot_grid[0][iy]))
        bm_sheet.faces.new((bot_grid[nx][iy], bot_grid[nx][iy + 1], top_grid[nx][iy + 1], top_grid[nx][iy]))

    new_mesh_object(
        "CorrugatedSheet",
        bm_sheet,
        mat=mat_rust,
        smooth=True,
        parent=root,
        location=(-0.12, 0.05, 0.02),
        rotation=(math.radians(8), math.radians(-10), math.radians(18)),
    )

    # 2. Rusted gear wheel (14-tooth cogwheel with central chrome bearing collar)
    gear_root = bpy.data.objects.new("RustedGear", None)
    gear_root.location = (-0.64, 0.34, 0.36)
    gear_root.rotation_euler = (math.radians(68), math.radians(14), math.radians(-38))
    bpy.context.collection.objects.link(gear_root)
    gear_root.parent = root

    create_cylinder("GearRim", 0.34, 0.07, (0, 0, 0), vertices=24, mat=mat_rust, bevel=0.008, parent=gear_root)
    create_cylinder("GearInnerHub", 0.14, 0.10, (0, 0, 0), vertices=16, mat=mat_dark, bevel=0.008, parent=gear_root)
    create_cylinder("GearChromeBearing", 0.085, 0.115, (0, 0, 0), vertices=14, mat=mat_chrome, bevel=0.006, parent=gear_root)
    teeth = 14
    for t in range(teeth):
        ang = (t / teeth) * math.tau
        tx = math.cos(ang) * 0.365
        ty = math.sin(ang) * 0.365
        create_box(
            f"GearTooth_{t}",
            (0.085, 0.068, 0.068),
            (tx, ty, 0),
            rotation=(0, 0, ang),
            mat=mat_rust,
            bevel=0.006,
            parent=gear_root,
        )

    # 3. Flanged steel pipe (angled pipe + twin bolted circular flanges + chrome bolts)
    p_start = Vector((0.35, -0.52, 0.16))
    p_mid = Vector((0.68, -0.10, 0.24))
    p_end = Vector((0.78, 0.38, 0.42))
    create_curved_tube("FlangedPipe", [p_start, p_mid, p_end], [0.105, 0.105, 0.105], vertices=16, cap_ends=True, mat=mat_dark, parent=root)

    for f_idx, (pos, dvec) in enumerate(((p_start, (p_mid - p_start).normalized()), (p_end, (p_end - p_mid).normalized()))):
        f_rot = dvec.to_track_quat("Z", "Y").to_euler()
        create_cylinder(f"PipeFlange_{f_idx}", 0.175, 0.045, pos, rotation=f_rot, vertices=16, mat=mat_rust if f_idx == 0 else mat_chrome, bevel=0.006, parent=root)
        # 6 chrome flange bolts around circumference
        rot_mat = f_rot.to_matrix()
        for b in range(6):
            ang = (b / 6.0) * math.tau
            b_off = rot_mat @ Vector((math.cos(ang) * 0.138, math.sin(ang) * 0.138, 0.0))
            create_cylinder(f"FlangeBolt_{f_idx}_{b}", 0.016, 0.068, pos + b_off, rotation=f_rot, vertices=6, mat=mat_chrome, smooth=False, parent=root)

    # 4. Broken solar panel frame leaning over the salvage
    solar_root = bpy.data.objects.new("BrokenSolarFrame", None)
    solar_root.location = (0.12, 0.38, 0.48)
    solar_root.rotation_euler = (math.radians(-42), math.radians(16), math.radians(-22))
    bpy.context.collection.objects.link(solar_root)
    solar_root.parent = root

    fw, fh = 0.96, 0.68
    # Aluminum chrome outer frame rails
    create_box("SolarRailTop", (fw, 0.045, 0.042), (0, fh * 0.5, 0), mat=mat_chrome, bevel=0.006, parent=solar_root)
    create_box("SolarRailBot", (fw, 0.045, 0.042), (0, -fh * 0.5, 0), mat=mat_chrome, bevel=0.006, parent=solar_root)
    create_box("SolarRailL", (0.045, fh, 0.042), (-fw * 0.5, 0, 0), mat=mat_chrome, bevel=0.006, parent=solar_root)
    create_box("SolarRailR", (0.045, fh, 0.042), (fw * 0.5, 0, 0), mat=mat_chrome, bevel=0.006, parent=solar_root)
    create_box("SolarMidBar", (0.032, fh, 0.034), (0, 0, 0), mat=mat_chrome, bevel=0.004, parent=solar_root)

    # Intact & cracked photovoltaic cell tiles (one corner missing/shattered for salvage feel)
    cell_positions = [(-0.24, 0.15), (-0.24, -0.15), (0.24, -0.15)]
    for c_i, (cx, cy) in enumerate(cell_positions):
        create_box(f"SolarCell_{c_i}", (0.41, 0.27, 0.018), (cx, cy, -0.004), mat=mat_solar, bevel=0.003, parent=solar_root)
    # Bent/cracked shard in top-right quadrant
    create_box(
        "SolarCellCracked",
        (0.24, 0.16, 0.016),
        (0.18, 0.11, 0.015),
        rotation=(math.radians(14), math.radians(-18), math.radians(12)),
        mat=mat_solar,
        bevel=0.002,
        parent=solar_root,
    )

    # 5. Weathered metal expedition toolbox resting on the front-right
    tb_root = bpy.data.objects.new("MetalToolbox", None)
    tb_root.location = (0.16, -0.22, 0.34)
    tb_root.rotation_euler = (math.radians(-6), math.radians(9), math.radians(28))
    bpy.context.collection.objects.link(tb_root)
    tb_root.parent = root

    create_box("ToolboxBase", (0.64, 0.32, 0.24), (0, 0, 0.12), mat=mat_toolbox, bevel=0.016, parent=tb_root)
    create_box("ToolboxLid", (0.66, 0.34, 0.09), (0, 0, 0.27), mat=mat_toolbox, bevel=0.02, parent=tb_root)
    # Chrome clasps & top handle
    for lx in (-0.18, 0.18):
        create_box(f"ToolboxClasp_{lx:.2f}", (0.06, 0.03, 0.09), (lx, -0.175, 0.23), mat=mat_chrome, bevel=0.005, parent=tb_root)
    create_tube("ToolboxHandleL", (-0.14, 0, 0.31), (-0.14, 0, 0.39), 0.012, mat=mat_chrome, vertices=8, parent=tb_root)
    create_tube("ToolboxHandleR", (0.14, 0, 0.31), (0.14, 0, 0.39), 0.012, mat=mat_chrome, vertices=8, parent=tb_root)
    create_tube("ToolboxHandleTop", (-0.15, 0, 0.39), (0.15, 0, 0.39), 0.014, mat=mat_chrome, vertices=10, parent=tb_root)

    ground_root(root, 0.0)
    return export_glb(os.path.join(OUT_DIR, "scrap_pile.glb"))


# ---------------------------------------------------------------------------
# Entrypoint
# ---------------------------------------------------------------------------

if __name__ == "__main__":
    results = [
        ("canyon_boulders.glb", build_canyon_boulders()),
        ("aurora_crystal.glb", build_aurora_crystal()),
        ("supply_cache.glb", build_supply_cache()),
        ("campfire.glb", build_campfire()),
        ("berry_bush.glb", build_berry_bush()),
        ("fallen_log.glb", build_fallen_log()),
        ("scrap_pile.glb", build_scrap_pile()),
    ]
    print("\n[Blender] Summary of exported Environment & Expedition Props:")
    for fname, kb in results:
        print(f"  - {fname:22s} {kb:7.1f} KB")
    print("[Blender] All 7 sculpted PBR prop assets generated successfully.")
