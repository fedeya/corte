# The 3D "corte." of Every Cut, made in Blender: the word set in Inter, extruded and bevelled, one
# GLB a letter so each can fly off on its own, and letters.ts, where each one goes in the word.
#
#   blender --background --factory-startup --python examples/launch/assets/logo3d/make.py
#
# Every letter stands on y = 0, its baseline, centered on x and z: letters.ts says where along x
# its middle is in the word, in the same units: a lowercase letter is about 0.41 tall.

import os

import bpy
import bmesh

here = os.path.dirname(os.path.abspath(__file__))
font = os.path.join(here, "..", "..", "..", "hello-video", "assets", "Inter-SemiBold.otf")
word = "corte."
names = ["c", "o", "r", "t", "e", "dot"]

bpy.ops.wm.read_factory_settings(use_empty=True)

data = bpy.data.curves.new("corte", type="FONT")
data.body = word
data.font = bpy.data.fonts.load(font)
data.size = 1
data.extrude = 0.09
data.bevel_depth = 0.025
data.bevel_resolution = 3
data.resolution_u = 5
data.align_x = "CENTER"
text = bpy.data.objects.new("corte", data)
bpy.context.collection.objects.link(text)

# Standing up: the word's height on Blender's z, which glTF makes y, its front toward glTF's +z.
text.rotation_euler = (1.5707963267948966, 0, 0)
bpy.context.view_layer.objects.active = text
text.select_set(True)
bpy.ops.object.convert(target="MESH")
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

white = bpy.data.materials.new("white")
white.diffuse_color = (1, 1, 1, 1)
text.data.materials.append(white)

# One mesh a letter: welded where its faces, sides and bevels meet, every letter of "corte." is
# one piece, so loose parts are letters.
bpy.ops.object.mode_set(mode="EDIT")
bpy.ops.mesh.select_all(action="SELECT")
bpy.ops.mesh.remove_doubles(threshold=0.0001)
bpy.ops.mesh.separate(type="LOOSE")
bpy.ops.object.mode_set(mode="OBJECT")
parts = sorted(bpy.context.scene.objects, key=lambda part: min(vertex.co.x for vertex in part.data.vertices))
assert len(parts) == len(names), f"{len(parts)} pieces for {len(names)} letters"

layout = []
for name, part in zip(names, parts):
    xs = [vertex.co.x for vertex in part.data.vertices]
    ys = [vertex.co.y for vertex in part.data.vertices]
    middle = ((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2)
    for vertex in part.data.vertices:
        vertex.co.x -= middle[0]
        vertex.co.y -= middle[1]
    bpy.ops.object.select_all(action="DESELECT")
    part.select_set(True)
    bpy.context.view_layer.objects.active = part
    # Flat faces stay flat and the bevels round off.
    bpy.ops.object.shade_smooth_by_angle(angle=0.6)
    mesh = bmesh.new()
    mesh.from_mesh(part.data)
    triangles = sum(len(face.verts) - 2 for face in mesh.faces)
    mesh.free()
    bpy.ops.export_scene.gltf(filepath=os.path.join(here, f"{name}.glb"), export_format="GLB", use_selection=True, export_yup=True)
    layout.append((name, middle[0], max(vertex.co.z for vertex in part.data.vertices), max(xs) - min(xs), triangles))

with open(os.path.join(here, "letters.ts"), "w") as out:
    out.write("// Made by make.py: where each letter of the 3D \"corte.\" goes in the word, and how big it is.\n")
    out.write("export const letters = [\n")
    for name, x, top, width, triangles in layout:
        out.write(f'  {{ name: "{name}", x: {x:.4f}, top: {top:.4f}, width: {width:.4f}, triangles: {triangles} }},\n')
    out.write("] as const\n")
