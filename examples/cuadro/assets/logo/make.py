# Makes the five letters of "corte" as models for Assets.model, one GLB each, so the film can
# drop them one by one. Run with:
#   blender -b --factory-startup --python examples/cuadro/assets/logo/make.py
import math
import os
import bpy

here = os.path.dirname(os.path.abspath(__file__))
font = bpy.data.fonts.load(os.path.join(here, "..", "fonts", "InterDisplay-Black.otf"))

# The factory scene's cube, camera and light would land in every file.
bpy.ops.object.select_all(action="SELECT")
bpy.ops.object.delete()

bpy.ops.object.text_add(location=(0, 0, 0))
text = bpy.context.object
text.data.body = "corte"
text.data.font = font
text.data.size = 1.0
text.data.extrude = 0.14
text.data.bevel_depth = 0.018
text.data.bevel_resolution = 1
text.data.resolution_u = 5
text.data.align_x = "CENTER"
# Stood up, facing the camera along +z once glTF turns Blender's z-up into y-up.
text.rotation_euler = (math.pi / 2, 0, 0)
bpy.ops.object.convert(target="MESH")
bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)
bpy.ops.object.mode_set(mode="EDIT")
bpy.ops.mesh.select_all(action="SELECT")
# Text converts to caps and sides that only touch: weld them, so each letter is one piece.
bpy.ops.mesh.remove_doubles(threshold=0.0005)
bpy.ops.mesh.separate(type="LOOSE")
bpy.ops.object.mode_set(mode="OBJECT")

pieces = list(bpy.context.scene.objects)
print("pieces", len(pieces))
letters = sorted(bpy.context.scene.objects, key=lambda o: min((o.matrix_world @ v.co).x for v in o.data.vertices))
for name, letter in zip("corte", letters):
    bpy.ops.object.select_all(action="DESELECT")
    letter.select_set(True)
    bpy.context.view_layer.objects.active = letter
    bpy.ops.object.shade_flat()
    bpy.ops.export_scene.gltf(filepath=os.path.join(here, f"{name}.glb"), use_selection=True, export_apply=True)
    print("wrote", name, len(letter.data.polygons), "faces")
