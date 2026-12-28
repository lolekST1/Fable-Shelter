# Called by low.mjs: blender -b --factory-startup --python low.py -- <folder> <triangles> <name>...
# <folder>/<name>.in.glb (plain, not packed) -> <folder>/<name>.out.glb: few triangles, one new texture with the colours
# of the full model baked on it. The place and size stay the same, because the eyelids (src/lids.json) are measured on the full model.
import math
import sys
import bmesh
import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

folder, target, names = (lambda a: (a[0], int(a[1]), a[2:]))(sys.argv[sys.argv.index('--') + 1:])
SIZE = 512


def only(*objs):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[-1]


def few(o, target):
    o.data.calc_loop_triangles()
    mod = o.modifiers.new('few', 'DECIMATE')
    mod.ratio = min(1, target / len(o.data.loop_triangles))
    mod.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier='few')


def tangled(o):
    """many generated models have a second, dark shell under the skin and faces turned inside out: black patches once simplified"""
    bm = bmesh.new()
    bm.from_mesh(o.data)
    n = sum(len(e.link_faces) != 2 for e in bm.edges)
    bm.free()
    return n > 50


def swell(o, by):
    normals = [v.normal.copy() for v in o.data.vertices]
    for v, n in zip(o.data.vertices, normals):
        v.co += n * by


def outer_skin(o):
    """one closed skin: swollen until the pinholes and cracks close, without the shells hidden inside, then shrunk back"""
    voxel = max(o.dimensions) / 140
    o.data.remesh_voxel_size = voxel
    bpy.ops.object.voxel_remesh()
    swell(o, voxel * 1.5)
    o.data.remesh_voxel_size = voxel
    bpy.ops.object.voxel_remesh()
    bm = bmesh.new()
    bm.from_mesh(o.data)
    tree = BVHTree.FromBMesh(bm)
    ways = [Vector((math.cos(i * 2.4) * math.sqrt(1 - z * z), math.sin(i * 2.4) * math.sqrt(1 - z * z), z)) for i in range(80) for z in [1 - (2 * i + 1) / 80]]
    left, inside = set(bm.faces), []
    while left:
        island = [left.pop()]
        for f in island:
            for e in f.edges:
                for g in e.link_faces:
                    if g in left:
                        left.remove(g)
                        island.append(g)
        if not any(w.dot(f.normal) > 0.1 and tree.ray_cast(f.calc_center_median() + f.normal * voxel * 0.1, w)[0] is None for f in island[::7] for w in ways):
            inside += island
    bmesh.ops.delete(bm, geom=inside, context='FACES')
    bm.to_mesh(o.data)
    bm.free()
    swell(o, voxel * -1.5)


for name in names:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 1
    bpy.ops.import_scene.gltf(filepath=f'{folder}/{name}.in.glb')
    meshes = [o for o in scene.objects if o.type == 'MESH']
    only(*meshes)
    if len(meshes) > 1:
        bpy.ops.object.join()
    high = bpy.context.view_layer.objects.active
    bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # the colour alone, without light
    for slot in high.material_slots:
        nodes, links = slot.material.node_tree.nodes, slot.material.node_tree.links
        colour = next(n for n in nodes if n.type == 'BSDF_PRINCIPLED').inputs['Base Color']
        emit = nodes.new('ShaderNodeEmission')
        if colour.links:
            links.new(colour.links[0].from_socket, emit.inputs['Color'])
        else:
            emit.inputs['Color'].default_value = colour.default_value
        links.new(emit.outputs[0], next(n for n in nodes if n.type == 'OUTPUT_MATERIAL').inputs['Surface'])

    low = high.copy()
    low.data = high.data.copy()
    scene.collection.objects.link(low)
    low.data.materials.clear()
    only(low)
    big = max(low.dimensions)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.customdata_custom_splitnormals_clear()
    bpy.ops.mesh.remove_doubles(threshold=big * 0.0005)  # the texture's seams split the surface: closed again
    bpy.ops.object.mode_set(mode='OBJECT')
    count = len(high.data.polygons)
    if tangled(low):
        outer_skin(low)
    few(low, target)
    bpy.ops.object.shade_smooth()
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=1.25, island_margin=0.006)
    bpy.ops.object.mode_set(mode='OBJECT')

    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.use_backface_culling = False
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    img = bpy.data.images.new(name, SIZE, SIZE)
    tex = nodes.new('ShaderNodeTexImage')
    tex.image = img
    nodes.active = tex
    low.data.materials.append(mat)
    only(high, low)
    bpy.ops.object.bake(type='EMIT', use_selected_to_active=True, cage_extrusion=big * 0.02, max_ray_distance=big * 0.1, margin=6)
    bsdf = next(n for n in nodes if n.type == 'BSDF_PRINCIPLED')
    links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
    bsdf.inputs['Metallic'].default_value = 0
    only(low)
    bpy.ops.export_scene.gltf(filepath=f'{folder}/{name}.out.glb', export_format='GLB', use_selection=True, export_image_format='WEBP', export_image_quality=82)
    print(f'LOW {name}: {count} -> {len(low.data.polygons)} triangles, {len(low.data.vertices)} points', flush=True)
