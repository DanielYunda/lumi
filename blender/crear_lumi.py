# -*- coding: utf-8 -*-
"""
crear_lumi.py - Construye a "Lumi" (mascota de Ruta Energia) en Blender desde cero.

Uso (headless):
  blender --background --factory-startup --python crear_lumi.py
  (opcional) ... --python crear_lumi.py -- --sin-render   -> solo .blend y .glb

Genera en la carpeta de este script:
  lumi.blend, lumi.glb, preview_frente.png, preview_boca_A.png, preview_saludo.png

Convenciones: Z arriba, el personaje mira hacia -Y. Su lado izquierdo (.L) es +X.
Todo es determinista (sin aleatoriedad).
"""
import bpy, bmesh, math, os, sys
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree

OUT = os.path.dirname(os.path.abspath(__file__))
ARGS = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
HACER_RENDER = "--sin-render" not in ARGS


# ---------------------------------------------------------------- utilidades
def lin(hexcol):
    """Hex sRGB -> RGB lineal (lo que esperan los nodos)."""
    h = hexcol.lstrip('#')
    c = [int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
    return tuple((x / 12.92) if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c)


def mix(a, b, t):
    t = max(0.0, min(1.0, t))
    return tuple(x + (y - x) * t for x, y in zip(a, b))


def smooth(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3 - 2 * t)


class MB:
    """Acumulador simple de malla: vertices, caras, material, color por vertice."""
    def __init__(self):
        self.v, self.c, self.f, self.m, self.closed, self.sm = [], [], [], [], [], []
        self.use_col = False

    def vert(self, co, col=None):
        self.v.append(Vector(co))
        self.c.append(col if col is not None else (1, 1, 1))
        if col is not None:
            self.use_col = True
        return len(self.v) - 1

    def face(self, idx, mat=0, closed=True, sm=True):
        self.f.append(tuple(idx)); self.m.append(mat); self.closed.append(closed); self.sm.append(sm)


def uv_sphere(mb, xf, segs=32, rings=17, mat=0, sm=True):
    """Esfera UV unitaria transformada por xf(p)->Vector. rings impar = sin anillo en el ecuador."""
    top = mb.vert(xf(Vector((0, 0, 1))))
    rows = []
    for i in range(1, rings):
        phi = math.pi * i / rings
        rows.append([mb.vert(xf(Vector((math.sin(phi) * math.cos(2 * math.pi * j / segs),
                                         math.sin(phi) * math.sin(2 * math.pi * j / segs),
                                         math.cos(phi))))) for j in range(segs)])
    bot = mb.vert(xf(Vector((0, 0, -1))))
    for j in range(segs):
        j2 = (j + 1) % segs
        mb.face((top, rows[0][j], rows[0][j2]), mat, sm=sm)
        mb.face((bot, rows[-1][j2], rows[-1][j]), mat, sm=sm)
    for i in range(len(rows) - 1):
        for j in range(segs):
            j2 = (j + 1) % segs
            mb.face((rows[i][j], rows[i + 1][j], rows[i + 1][j2], rows[i][j2]), mat, sm=sm)


def ellipsoid(mb, center, radii, mat=0, rot=None, segs=32, rings=17):
    c = Vector(center); rx, ry, rz = radii
    R = rot if rot is not None else Matrix.Identity(3)
    uv_sphere(mb, lambda p: c + R @ Vector((p.x * rx, p.y * ry, p.z * rz)), segs, rings, mat)


def capsule(mb, a, b, r, mat=0, segs=24, rings=13):
    a, b = Vector(a), Vector(b)
    d = b - a; L = d.length
    q = Vector((0, 0, 1)).rotation_difference(d.normalized())
    mid = (a + b) / 2

    def xf(p):
        s = (L / 2) if p.z > 1e-6 else (-L / 2 if p.z < -1e-6 else 0.0)
        return mid + q @ Vector((p.x * r, p.y * r, p.z * r + s))
    uv_sphere(mb, xf, segs, rings, mat)


def tube(mb, pts, radii, sides=10, loop=False, mat=0, cap=True, closed=True):
    pts = [Vector(p) for p in pts]
    n = len(pts)
    T = []
    for i in range(n):
        if loop:
            t = pts[(i + 1) % n] - pts[i - 1]
        else:
            t = pts[min(i + 1, n - 1)] - pts[max(i - 1, 0)]
        T.append(t.normalized())
    ref = Vector((0, 0, 1)) if abs(T[0].z) < 0.9 else Vector((1, 0, 0))
    N = T[0].cross(ref).normalized()
    rings = []
    for i in range(n):
        N = (N - T[i] * N.dot(T[i])).normalized()
        B = T[i].cross(N)
        r = radii[i] if isinstance(radii, (list, tuple)) else radii
        rings.append([mb.vert(pts[i] + (N * math.cos(2 * math.pi * k / sides) +
                                         B * math.sin(2 * math.pi * k / sides)) * r) for k in range(sides)])
    for i in range(n if loop else n - 1):
        r0, r1 = rings[i], rings[(i + 1) % n]
        for k in range(sides):
            k2 = (k + 1) % sides
            mb.face((r0[k], r0[k2], r1[k2], r1[k]), mat, closed)
    if cap and not loop:
        c0, c1 = mb.vert(pts[0]), mb.vert(pts[-1])
        for k in range(sides):
            k2 = (k + 1) % sides
            mb.face((c0, rings[0][k2], rings[0][k]), mat, closed)
            mb.face((c1, rings[-1][k], rings[-1][k2]), mat, closed)


def ring_pts(center, axis, rx, ry=None, n=40):
    ry = rx if ry is None else ry
    q = Vector((0, 0, 1)).rotation_difference(Vector(axis).normalized())
    c = Vector(center)
    return [c + q @ Vector((rx * math.cos(2 * math.pi * k / n), ry * math.sin(2 * math.pi * k / n), 0))
            for k in range(n)]


def torus(mb, center, axis, R, r, mat=0, n=40, sides=10, ry=None):
    tube(mb, ring_pts(center, axis, R, ry, n), r, sides, loop=True, mat=mat)


BOLT = [(0.15, 0.5), (-0.20, -0.02), (0.02, -0.02), (-0.12, -0.5), (0.22, 0.06), (0.0, 0.06)]


def bolt(mb, center, size, thick, rot_y=0.0, mat=0):
    """Rayo extruido mirando a -Y."""
    R = Matrix.Rotation(math.radians(rot_y), 3, 'Y')
    c = Vector(center)
    fr = [mb.vert(c + R @ Vector((x * size, -thick / 2, z * size))) for x, z in BOLT]
    bk = [mb.vert(c + R @ Vector((x * size, thick / 2, z * size))) for x, z in BOLT]
    mb.face(fr, mat, sm=False); mb.face(list(reversed(bk)), mat, sm=False)
    n = len(BOLT)
    for i in range(n):
        j = (i + 1) % n
        mb.face((fr[i], bk[i], bk[j], fr[j]), mat, sm=False)


# ---------------------------------------------------------------- escena limpia
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o, do_unlink=True)
for coll in (bpy.data.meshes, bpy.data.materials, bpy.data.lights, bpy.data.cameras,
             bpy.data.armatures, bpy.data.worlds):
    for d in list(coll):
        coll.remove(d)
scene = bpy.context.scene
SC = scene.collection


# ---------------------------------------------------------------- materiales
def material(name, color=None, rough=0.4, emit=None, emit_str=0.0, coat=0.0, vcol=False, metal=0.0, coat_rough=0.08):
    m = bpy.data.materials.new(name)
    if m.node_tree is None:
        m.use_nodes = True
    nt = m.node_tree
    p = next(n for n in nt.nodes if n.bl_idname == 'ShaderNodeBsdfPrincipled')
    if color is not None:
        p.inputs['Base Color'].default_value = (*lin(color), 1)
        m.diffuse_color = (*lin(color), 1)
    p.inputs['Roughness'].default_value = rough
    p.inputs['Metallic'].default_value = metal
    p.inputs['Coat Weight'].default_value = coat
    p.inputs['Coat Roughness'].default_value = coat_rough
    if emit is not None:
        p.inputs['Emission Color'].default_value = (*lin(emit), 1)
        p.inputs['Emission Strength'].default_value = emit_str
    if vcol:
        a = nt.nodes.new('ShaderNodeVertexColor'); a.layer_name = "Col"; a.location = (-400, 200)
        nt.links.new(a.outputs['Color'], p.inputs['Base Color'])
        if emit_str > 0:
            nt.links.new(a.outputs['Color'], p.inputs['Emission Color'])
            p.inputs['Emission Strength'].default_value = emit_str
    return m


M_CAB = material("M_Cabeza", rough=0.25, coat=0.5, vcol=True, emit_str=0.35, coat_rough=0.18)
M_OJO = material("M_Ojo", rough=0.12, coat=1.0, vcol=True)
M_BRILLO = material("M_Brillo", "#FFFFFF", rough=0.3, emit="#FFFFFF", emit_str=2.0)
M_BOCA = material("M_Boca", "#4A0E2A", rough=0.5)
M_LENGUA = material("M_Lengua", "#FF6F91", rough=0.5, emit="#FF6F91", emit_str=0.2)
M_DIENTE = material("M_Diente", "#F4F7FF", rough=0.35, emit="#FFFFFF", emit_str=0.25)
M_CEJA = material("M_Ceja", "#17507A", rough=0.5)
M_TRAJE = material("M_Traje", "#4A3AD0", rough=0.42, coat=0.35)
M_BOTA = material("M_Bota", "#22197A", rough=0.35, coat=0.5)
M_GUANTE = material("M_Guante", "#6A4CF0", rough=0.4, coat=0.3)
M_CIAN = material("M_Cian", "#3FF2E3", rough=0.3, emit="#3FF2E3", emit_str=3.0)
M_AMAR = material("M_Amarillo", "#FFE04A", rough=0.3, emit="#FFE04A", emit_str=3.5)
M_INSIG = material("M_Insignia", "#2A1E8E", rough=0.3, coat=0.6)
M_SUELO = material("M_Suelo", "#141640", rough=0.25)


# ---------------------------------------------------------------- armature
arm_data = bpy.data.armatures.new("Lumi_Rig")
ARM = bpy.data.objects.new("Lumi_Rig", arm_data)
SC.objects.link(ARM)
bpy.context.view_layer.objects.active = ARM
ARM.select_set(True)
bpy.ops.object.mode_set(mode='EDIT')
EB = arm_data.edit_bones

J = {  # articulaciones (espacio mundo = espacio armature)
    'hombro.L': Vector((0.24, 0.0, 0.95)), 'codo.L': Vector((0.37, 0.0, 0.75)), 'muneca.L': Vector((0.45, -0.03, 0.56)),
}
for k in list(J):
    J[k.replace('.L', '.R')] = Vector((-J[k].x, J[k].y, J[k].z))


def new_bone(name, h, t, parent=None, connect=False):
    b = EB.new(name); b.head = h; b.tail = t; b.roll = 0.0
    if parent:
        b.parent = EB[parent]; b.use_connect = connect


new_bone('raiz', (0, 0, 0), (0, 0, 0.25))
new_bone('torso', (0, 0, 0.50), (0, 0, 1.04), 'raiz')
new_bone('cabeza', (0, 0, 1.04), (0, 0, 1.75), 'torso', True)
for s in ('L', 'R'):
    new_bone('brazo_sup.' + s, J['hombro.' + s], J['codo.' + s], 'torso')
    new_bone('antebrazo.' + s, J['codo.' + s], J['muneca.' + s], 'brazo_sup.' + s, True)
    sx = 1 if s == 'L' else -1
    new_bone('pierna.' + s, (0.12 * sx, 0, 0.52), (0.12 * sx, 0, 0.10), 'raiz')
bpy.ops.object.mode_set(mode='OBJECT')


def make_obj(name, mb, mats, bone=None, recalc=True):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in mb.v], [], mb.f)
    me.update()
    for m in mats:
        me.materials.append(m)
    me.polygons.foreach_set("material_index", mb.m)
    me.polygons.foreach_set("use_smooth", mb.sm)
    if recalc and any(mb.closed):
        bm = bmesh.new(); bm.from_mesh(me); bm.faces.ensure_lookup_table()
        bmesh.ops.recalc_face_normals(bm, faces=[bm.faces[i] for i, c in enumerate(mb.closed) if c])
        bm.to_mesh(me); bm.free()
    if mb.use_col:
        at = me.color_attributes.new("Col", 'FLOAT_COLOR', 'POINT')
        flat = []
        for c in mb.c:
            flat.extend((c[0], c[1], c[2], 1.0))
        at.data.foreach_set("color", flat)
    me.update()
    ob = bpy.data.objects.new(name, me)
    SC.objects.link(ob)
    if bone:
        # "Skinning" rigido: 100% de peso al hueso + modificador Armature (sale como skin en glTF)
        vg = ob.vertex_groups.new(name=bone)
        vg.add(list(range(len(mb.v))), 1.0, 'REPLACE')
        mod = ob.modifiers.new("Armature", 'ARMATURE'); mod.object = ARM
        ob.parent = ARM
    return ob


def add_shape_keys(ob, keys):
    ob.shape_key_add(name="Basis", from_mix=False)
    for name, verts in keys:
        assert len(verts) == len(ob.data.vertices), name
        k = ob.shape_key_add(name=name, from_mix=False)
        flat = []
        for v in verts:
            flat.extend(v)
        k.data.foreach_set("co", flat)
        k.value = 0.0


# ---------------------------------------------------------------- cabeza (gota / llama)
HC = Vector((0, 0, 1.45)); HR = 0.41
HX = 1.08          # ancho extra (cabeza chibi mas ancha que el torso)
TIP_STRETCH = 1.45


def head_xf(p):
    x, y, z = p.x, p.y, p.z
    if z > 0:  # mitad superior: se estrecha en punta concava
        rxy = math.hypot(x, y)
        prof = math.cos(math.pi * min(z, 1.0) / 2) ** 1.5
        if rxy > 1e-9:
            x, y = x / rxy * prof, y / rxy * prof
        else:
            x = y = 0.0
        z = z * TIP_STRETCH
    x += 0.30 * max(0.0, z - 0.45) ** 2  # la punta se curva hacia +X
    return HC + Vector((x * HR * HX, y * HR * 0.98, z * HR))


HEAD_STOPS = [(0.0, lin("#1FBCCC")), (0.30, lin("#4FE3D2")), (0.58, lin("#A2F57C")),
              (0.80, lin("#DAF552")), (1.0, lin("#FFD83A"))]


def head_color(z):
    t = (z - 1.12) / (2.03 - 1.12)
    t = max(0.0, min(1.0, t))
    for (t0, c0), (t1, c1) in zip(HEAD_STOPS, HEAD_STOPS[1:]):
        if t <= t1:
            return mix(c0, c1, (t - t0) / (t1 - t0))
    return HEAD_STOPS[-1][1]


mb = MB()
uv_sphere(mb, head_xf, segs=72, rings=49)
for i, v in enumerate(mb.v):
    mb.c[i] = head_color(v.z)
mb.use_col = True
HEAD_BVH = BVHTree.FromPolygons([tuple(v) for v in mb.v], mb.f)
OB_CAB = make_obj("Lumi_Cabeza", mb, [M_CAB], 'cabeza')


def surf(x, z):
    loc, nrm, _, _ = HEAD_BVH.ray_cast(Vector((x, -3.0, z)), Vector((0, 1, 0)))
    n = Vector((0, 0, 0))
    for dx, dz in ((0, 0), (0.008, 0), (-0.008, 0), (0, 0.008), (0, -0.008)):
        _, nn, _, _ = HEAD_BVH.ray_cast(Vector((x + dx, -3.0, z + dz)), Vector((0, 1, 0)))
        if nn is not None:
            n += nn if nn.y < 0 else -nn
    return loc, n.normalized()


def proj(x, z, off):
    loc, n = surf(x, z)
    return loc + n * off


def disc(mb, center2d, a, b, nr, segs, map2d, mat=0, colf=None, matf=None):
    """Disco polar (decal). map2d(u,v,f)->(u',v',off). Winding CCW visto desde -Y."""
    cx, cz = center2d

    def P(u, v, f):
        uu, vv, off = map2d(u, v, f)
        return proj(cx + uu, cz + vv, off)
    c = mb.vert(P(0, 0, 0), colf(0, 0, 0) if colf else None)
    rings = []
    for i in range(1, nr + 1):
        f = i / nr
        row = []
        for j in range(segs):
            th = 2 * math.pi * j / segs
            u, v = a * f * math.cos(th), b * f * math.sin(th)
            row.append(mb.vert(P(u, v, f), colf(u, v, f) if colf else None))
        rings.append(row)
    for j in range(segs):
        j2 = (j + 1) % segs
        mb.face((c, rings[0][j], rings[0][j2]), mat, closed=False)
    for i in range(nr - 1):
        for j in range(segs):
            j2 = (j + 1) % segs
            th = 2 * math.pi * (j + 0.5) / segs
            m = matf(i, th) if matf else mat
            mb.face((rings[i][j], rings[i + 1][j], rings[i + 1][j2], rings[i][j2]), m, closed=False)


# ---------------------------------------------------------------- ojos (+ parpadeo)
EA, EB_ = 0.068, 0.097
EYE_Z = HC.z - 0.01
EYE_X = 0.152
C_OUT, C_NAVY, C_TEAL = lin("#080C26"), lin("#13275E"), lin("#25B4CC")


def build_eyes(blink):
    mb = MB()
    for side in (1, -1):
        cx = side * EYE_X
        vc = -0.32 * EB_

        def squash(u, v):
            if not blink:
                return u, v
            k = (u / EA)
            return u, vc - 0.16 * EB_ * (1 - min(1.0, k * k)) + v * 0.07

        def bulge(f):
            return 0.004 if blink else 0.003 + 0.011 * (1 - f * f)

        def eye_map(u, v, f):
            uu, vv = squash(u, v)
            return uu, vv, bulge(f)

        def eye_col(u, v, f):
            if f > 0.84:
                return C_OUT
            t = smooth((-v / EB_ + 0.05) / 0.75)
            return mix(C_NAVY, C_TEAL, 0.85 * t)
        disc(mb, (cx, EYE_Z), EA, EB_, 8, 40, eye_map, 0, eye_col)

        # brillos (misma direccion de luz en ambos ojos: arriba-izquierda)
        for (hu, hv, hr) in ((-0.30 * EA, 0.38 * EB_, 0.30 * EA), (0.38 * EA, -0.30 * EB_, 0.14 * EA)):
            def hl_map(u, v, f, hu=hu, hv=hv):
                if blink:
                    uu, vv = squash(0, 0)
                    return uu, vv, -0.02
                fr = math.hypot((hu + u) / EA, (hv + v) / EB_)
                return hu + u, hv + v, bulge(min(fr, 1.0)) + 0.004
            disc(mb, (cx, EYE_Z), hr, hr, 2, 16, hl_map, 1, lambda u, v, f: (1, 1, 1))

        # pestana (flick en la esquina exterior superior)
        p2d = [(EA * math.cos(math.radians(t)), EB_ * math.sin(math.radians(t))) for t in (62, 42, 24, 10)]
        p2d += [(1.22 * EA, 0.22 * EB_), (1.40 * EA, 0.42 * EB_)]
        pts = []
        for (u, v) in p2d:
            uu, vv = squash(u, v)
            pts.append(proj(cx + side * uu, EYE_Z + vv, 0.006))
        tube(mb, pts, [0.004, 0.006, 0.0068, 0.0068, 0.005, 0.0016], 8, mat=0, closed=True)
    return mb


mb0 = build_eyes(False)
mb1 = build_eyes(True)
# pestanas: colorear oscuros los vertices que no tienen color asignado explicitamente
# (tube() no asigna color -> blanco por defecto); se corrige aqui
n_disc_eye = 1 + 8 * 40
n_hl = (1 + 2 * 16) * 2
n_lash = 6 * 8 + 2
idx = 0
for side in range(2):
    idx += n_disc_eye + n_hl
    for k in range(idx, idx + n_lash):
        mb0.c[k] = C_OUT
    idx += n_lash
OB_OJOS = make_obj("Lumi_Ojos", mb0, [M_OJO, M_BRILLO], 'cabeza')
add_shape_keys(OB_OJOS, [("parpadeo", mb1.v)])


# ---------------------------------------------------------------- boca (visemas)
# Las mismas 9 formas que la versión 2D (lumi/public/js/lipsync.js), inspiradas en la tabla clásica
# de bocas de animación, más las bocas de las expresiones.
#   w = mitad del ancho · ht / hb = cuánto sube el labio de arriba / baja el de abajo · c = sonrisa
#   dA / dB = alto de los dientes de arriba / de abajo (fijo: no se estira aunque la boca abra más)
MOUTH_C = (0.0, HC.z - 0.178)
MOUTH_STATES = {
    'M': dict(w=0.050, ht=0.003, hb=0.004, c=0.012, dA=0.0, dB=0.0),      # labios juntos (base)
    'A': dict(w=0.062, ht=0.022, hb=0.060, c=0.014, dA=0.014, dB=0.009),
    'E': dict(w=0.066, ht=0.016, hb=0.036, c=0.016, dA=0.014, dB=0.011),
    'I': dict(w=0.068, ht=0.011, hb=0.017, c=0.014, dA=0.012, dB=0.012),  # dientes juntos (I, S, Z)
    'O': dict(w=0.036, ht=0.032, hb=0.048, c=0.0, dA=0.011, dB=0.0),
    'U': dict(w=0.026, ht=0.022, hb=0.026, c=-0.002, dA=0.008, dB=0.006),
    'F': dict(w=0.058, ht=0.012, hb=0.005, c=0.010, dA=0.012, dB=0.0),    # dientes sobre el labio
    'L': dict(w=0.058, ht=0.020, hb=0.044, c=0.014, dA=0.013, dB=0.007),
    'R': dict(w=0.050, ht=0.013, hb=0.024, c=0.008, dA=0.012, dB=0.011),
    'sonrisa': dict(w=0.064, ht=0.005, hb=0.026, c=0.030, dA=0.011, dB=0.0),
    'triste': dict(w=0.044, ht=0.003, hb=0.004, c=-0.024, dA=0.0, dB=0.0),
    'firme': dict(w=0.046, ht=0.002, hb=0.003, c=0.0, dA=0.0, dB=0.0),
}
LABIO = 0.0032                # grosor del borde oscuro (los labios), igual en toda la boca
MOUTH_RINGS = 8               # anillos del disco: interior oscuro, franja de dientes y borde
K_DIENTES = 6 / MOUTH_RINGS   # hasta aqui llega el interior oscuro (fraccion del radio)
K_LABIO = 7 / MOUTH_RINGS     # aqui empieza el borde


def build_mouth(st):
    mb = MB()

    def mmap(u, v, f):
        # u,v vienen de un disco unitario; f = distancia al centro (0..1)
        if f <= 0:
            return 0.0, -st['c'] * 0.35, 0.0028
        th = math.atan2(v, u)
        cu, sv = math.cos(th), math.sin(th)
        arriba = sv >= 0
        h = max(st['ht'] if arriba else st['hb'], 1e-5)
        R = 1.0 / math.sqrt((cu / st['w']) ** 2 + (sv / h) ** 2)
        px, py = R * cu, R * sv                          # contorno exterior de la boca
        k = max(0.0, 1 - LABIO / R)
        ox, oy = px * k, py * k                          # borde interior del labio
        d = st['dA'] if arriba else st['dB']
        qx, qy = ox, math.copysign(max(0.0, abs(oy) - d), oy)  # los dientes cuelgan en vertical
        if f <= K_DIENTES:                               # interior oscuro (y lengua)
            t = f / K_DIENTES
            x, y = qx * t, qy * t
        elif f <= K_LABIO:                               # franja de dientes
            t = (f - K_DIENTES) / (K_LABIO - K_DIENTES)
            x, y = qx + (ox - qx) * t, qy + (oy - qy) * t
        else:                                            # borde oscuro
            t = (f - K_LABIO) / (1 - K_LABIO)
            x, y = ox + (px - ox) * t, oy + (py - oy) * t
        y += st['c'] * (x / st['w']) ** 2 - st['c'] * 0.35  # sonrisa: comisuras arriba
        return x, y, 0.0028

    def mat_f(i, th):
        deg = math.degrees(th) % 360
        if i == MOUTH_RINGS - 2:                         # borde
            return 0
        if i == MOUTH_RINGS - 3:                         # dientes (arriba y abajo)
            return 2
        if 3 <= i <= 4 and 205 < deg < 335:              # lengua: media luna abajo, junto a los dientes
            return 1
        return 0
    disc(mb, MOUTH_C, 1.0, 1.0, MOUTH_RINGS, 36, mmap, 0, None, mat_f)
    return mb


OB_BOCA = make_obj("Lumi_Boca", build_mouth(MOUTH_STATES['M']), [M_BOCA, M_LENGUA, M_DIENTE], 'cabeza')
add_shape_keys(OB_BOCA, [("boca_" + k, build_mouth(MOUTH_STATES[k]).v)
                         for k in ('A', 'E', 'I', 'O', 'U', 'F', 'L', 'R', 'sonrisa', 'triste', 'firme')])


# ---------------------------------------------------------------- lienzo de la boca (para la web)
# Una "calcomania" curva pegada a la cara. En la web, Three.js le pinta encima la boca con el MISMO
# dibujo de la version 2D (lumi/public/js/boca.js): asi las dos versiones tienen la misma boca.
# Cubre esta zona del dibujo 2D (en pixeles del SVG de 300 x 480):
LIENZO = dict(x=120, y=166, ancho=60, alto=36)
PX = 0.0068   # metros por pixel del dibujo 2D: la boca queda un 25 % mas grande que en 2D, como se pidio
M_LIENZO = material("M_BocaLienzo", "#FFFFFF", rough=1.0)
next(n for n in M_LIENZO.node_tree.nodes if n.bl_idname == 'ShaderNodeBsdfPrincipled').inputs['Alpha'].default_value = 0.0


def build_lienzo():
    mb, uvs = MB(), []
    nx, nz = 30, 18
    fila = []
    for j in range(nz + 1):
        renglon = []
        for i in range(nx + 1):
            sx = LIENZO['x'] + LIENZO['ancho'] * i / nx
            sy = LIENZO['y'] + LIENZO['alto'] * j / nz
            x = (sx - 150) * PX                 # derecha del dibujo = +X (lado izquierdo de Lumi)
            z = MOUTH_C[1] - (sy - 182) * PX    # el centro de la boca 2D (150, 182) cae en MOUTH_C
            renglon.append(mb.vert(proj(x, z, 0.0045)))
            uvs.append((i / nx, 1 - j / nz))    # arriba del dibujo = arriba de la textura
        fila.append(renglon)
    for j in range(nz):
        for i in range(nx):
            a, b = fila[j][i], fila[j][i + 1]
            c, d = fila[j + 1][i + 1], fila[j + 1][i]
            mb.face((a, d, c, b), 0, closed=False)   # antihorario visto de frente
    return mb, uvs


_mb_lienzo, _uvs_lienzo = build_lienzo()
OB_LIENZO = make_obj("Lumi_BocaLienzo", _mb_lienzo, [M_LIENZO], 'cabeza', recalc=False)
_capa_uv = OB_LIENZO.data.uv_layers.new(name="UVMap")
for _loop in OB_LIENZO.data.loops:
    _capa_uv.data[_loop.index].uv = _uvs_lienzo[_loop.vertex_index]


# ---------------------------------------------------------------- cejas
BROWS = {  # alturas (interior, medio, exterior) relativas al centro de la cabeza
    'neutral': (HC.z + 0.128, HC.z + 0.142, HC.z + 0.130),
    'preocupada': (HC.z + 0.172, HC.z + 0.152, HC.z + 0.122),
    'feliz': (HC.z + 0.155, HC.z + 0.180, HC.z + 0.158),
    'firme': (HC.z + 0.110, HC.z + 0.128, HC.z + 0.136),
    'sorprendida': (HC.z + 0.168, HC.z + 0.190, HC.z + 0.170),
}


def build_brows(state):
    mb = MB()
    zi, zm, zo = BROWS[state]
    for side in (1, -1):
        pts = []
        for k in range(7):
            t = k / 6
            x = side * (0.098 + 0.11 * t)
            # parabola por 3 puntos (interior, medio, exterior)
            z = zi * (1 - t) * (1 - 2 * t) + zm * 4 * t * (1 - t) + zo * t * (2 * t - 1)
            pts.append(proj(x, z, 0.004))
        rad = [0.0035 + 0.0035 * math.sin(math.pi * (k / 6) * 0.9 + 0.15) for k in range(7)]
        tube(mb, pts, rad, 8)
    return mb


OB_CEJAS = make_obj("Lumi_Cejas", build_brows('neutral'), [M_CEJA], 'cabeza')
add_shape_keys(OB_CEJAS, [("cejas_" + k, build_brows(k).v)
                          for k in ('preocupada', 'feliz', 'firme', 'sorprendida')])


# ---------------------------------------------------------------- mejillas (rubor suave via color por vertice)
mb = MB()
PINK = lin("#FF86B4")
for side in (1, -1):
    cx, cz = side * 0.245, HC.z - 0.125

    def ck_col(u, v, f, cz=cz):
        return mix(PINK, head_color(cz + v), smooth((f - 0.25) / 0.75))
    disc(mb, (cx, cz), 0.058, 0.036, 5, 28, lambda u, v, f: (u, v, 0.0018), 0, ck_col)
OB_MEJ = make_obj("Lumi_Mejillas", mb, [M_CAB], 'cabeza', recalc=False)

# rayo flotante junto a la punta
mb = MB()
bolt(mb, (0.43, 0.0, 2.06), 0.26, 0.035, rot_y=-12)
OB_RAYO = make_obj("Lumi_Rayo", mb, [M_AMAR], 'cabeza')


# ---------------------------------------------------------------- torso
TOR_C, TOR_R = Vector((0, 0, 0.80)), (0.27, 0.22, 0.30)
PEL_C, PEL_R = Vector((0, 0, 0.55)), (0.235, 0.19, 0.16)


def ell_r(c, r, z):
    k = 1 - ((z - c.z) / r[2]) ** 2
    s = math.sqrt(max(0.0, k))
    return r[0] * s, r[1] * s


def tor_front_y(x, z):
    k = 1 - (x / TOR_R[0]) ** 2 - ((z - TOR_C.z) / TOR_R[2]) ** 2
    return -TOR_R[1] * math.sqrt(max(0.0, k))


mb = MB()
ellipsoid(mb, TOR_C, TOR_R, 0)
ellipsoid(mb, PEL_C, PEL_R, 0)
torus(mb, (0, 0, 1.02), (0, 0, 1), 0.175, 0.045, 0, ry=0.15)          # cuello del traje
torus(mb, (0, 0, 0.985), (0, 0, 1), 0.222, 0.011, 1, ry=0.19)         # linea cian del cuello
rx, ry = ell_r(PEL_C, PEL_R, 0.60)
torus(mb, (0, 0, 0.60), (0, 0, 1), rx + 0.004, 0.011, 1, ry=ry + 0.004)  # cinturon
for sx in (1, -1):  # costuras frontales
    pts = []
    for k in range(11):
        z = 0.97 - 0.35 * k / 10
        x = sx * (0.105 + 0.045 * (k / 10) ** 1.5)
        pts.append((x, tor_front_y(x, z) - 0.004, z))
    tube(mb, pts, 0.0085, 8, mat=1)
    pts = []  # costuras laterales
    for k in range(11):
        z = 0.97 - 0.36 * k / 10
        rxz, _ = ell_r(TOR_C, TOR_R, z)
        pts.append((sx * (rxz + 0.003), 0.02, z))
    tube(mb, pts, 0.0085, 8, mat=1)
# insignia del pecho
bz = 0.865
tube(mb, [(0, -0.195, bz), (0, -0.226, bz)], 0.068, 40, mat=2)
torus(mb, (0, -0.226, bz), (0, 1, 0), 0.068, 0.0075, 1)
bolt(mb, (0, -0.232, bz), 0.105, 0.012, rot_y=0, mat=3)
OB_TORSO = make_obj("Lumi_Torso", mb, [M_TRAJE, M_CIAN, M_INSIG, M_AMAR], 'torso')
for i, p in enumerate(OB_TORSO.data.polygons):  # insignia plana
    if p.material_index in (2, 3):
        p.use_smooth = False


# ---------------------------------------------------------------- brazos
for s in ('L', 'R'):
    S, E, W = J['hombro.' + s], J['codo.' + s], J['muneca.' + s]
    mb = MB()
    capsule(mb, S, E, 0.068, 0)
    d = (E - S).normalized()
    torus(mb, S + d * 0.075, d, 0.070, 0.0095, 1)
    make_obj("Lumi_BrazoSup." + s, mb, [M_TRAJE, M_CIAN], 'brazo_sup.' + s)

    mb = MB()
    capsule(mb, E, W, 0.062, 0)
    d = (W - E).normalized()
    q = Vector((0, 0, 1)).rotation_difference(d).to_matrix()
    H = W + d * 0.075
    ellipsoid(mb, H, (0.072, 0.052, 0.085), 2, rot=q, segs=28, rings=15)  # guante
    t0 = H + Vector((0, -0.035, 0.015))
    capsule(mb, t0, t0 + Vector((0.0, -0.045, -0.035)), 0.024, 2, 16, 9)  # pulgar
    torus(mb, W - d * 0.005, d, 0.068, 0.016, 2)                              # puno del guante
    torus(mb, W - d * 0.03, d, 0.064, 0.009, 1)                               # linea cian
    make_obj("Lumi_Antebrazo." + s, mb, [M_TRAJE, M_CIAN, M_GUANTE], 'antebrazo.' + s)


# ---------------------------------------------------------------- piernas y botas
for s in ('L', 'R'):
    sx = 1 if s == 'L' else -1
    mb = MB()
    LC, LR = Vector((0.12 * sx, 0, 0.34)), (0.088, 0.088, 0.21)
    ellipsoid(mb, LC, LR, 0)
    torus(mb, (0.12 * sx, -0.003, 0.33), (0, 0, 1), 0.089, 0.0095, 1)        # rodilla
    BC, BR = Vector((0.125 * sx, -0.035, 0.075)), (0.105, 0.15, 0.085)
    ellipsoid(mb, BC, BR, 2)                                                 # bota
    ellipsoid(mb, (0.123 * sx, -0.005, 0.165), (0.096, 0.1, 0.09), 2)        # cana de la bota
    torus(mb, (0.123 * sx, -0.005, 0.235), (0, 0, 1), 0.087, 0.013, 1, ry=0.09)  # ribete superior
    rbx, rby = ell_r(BC, BR, 0.035)
    torus(mb, (0.125 * sx, -0.035, 0.035), (0, 0, 1), rbx + 0.003, 0.012, 1, ry=rby + 0.003)  # suela
    make_obj("Lumi_Pierna." + s, mb, [M_TRAJE, M_CIAN, M_BOTA], 'pierna.' + s)


# ---------------------------------------------------------------- suelo / plataforma (no se exporta)
mb = MB()
disc_c = mb.vert((0, 0, 0.0))
ring = [mb.vert((0.62 * math.cos(2 * math.pi * k / 64), 0.62 * math.sin(2 * math.pi * k / 64), 0.0)) for k in range(64)]
for k in range(64):
    mb.face((disc_c, ring[k], ring[(k + 1) % 64]), 0, closed=False)
torus(mb, (0, 0, 0.004), (0, 0, 1), 0.55, 0.010, 1, n=96)
torus(mb, (0, 0, 0.004), (0, 0, 1), 0.40, 0.005, 1, n=96)
OB_SUELO = make_obj("Plataforma", mb, [M_SUELO, M_CIAN], None, recalc=False)


# ---------------------------------------------------------------- guardar + exportar (pose de reposo)
blend_path = os.path.join(OUT, "lumi.blend")
glb_path = os.path.join(OUT, "lumi.glb")

for o in scene.objects:
    o.select_set(False)
ARM.select_set(True)
for c in ARM.children:
    c.select_set(True)
bpy.context.view_layer.objects.active = ARM


# ---------------------------------------------------------------- render setup
def setup_render():
    r = scene.render
    r.engine = 'BLENDER_EEVEE'
    r.resolution_x = r.resolution_y = 900
    r.resolution_percentage = 100
    r.image_settings.file_format = 'PNG'
    try:
        scene.eevee.taa_render_samples = 32
    except Exception as e:
        print("eevee samples:", e)
    try:
        scene.view_settings.view_transform = 'Standard'
    except Exception as e:
        print("view_transform:", e)

    world = bpy.data.worlds.new("Fondo")
    scene.world = world
    if world.node_tree is None:
        world.use_nodes = True
    bg = next(n for n in world.node_tree.nodes if n.bl_idname == 'ShaderNodeBackground')
    bg.inputs['Color'].default_value = (*lin("#0B0E2E"), 1)
    bg.inputs['Strength'].default_value = 1.0

    def light(name, kind, loc, energy, color="#FFFFFF", size=1.0, target=(0, 0, 1.0)):
        ld = bpy.data.lights.new(name, kind)
        ld.energy = energy
        ld.color = lin(color)
        if kind == 'AREA':
            ld.size = size
        ob = bpy.data.objects.new(name, ld)
        SC.objects.link(ob)
        ob.location = loc
        ob.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
        return ob
    light("Luz_Clave", 'AREA', (2.6, -4.0, 3.8), 650, "#FFF6EE", 4.0)
    light("Luz_Relleno", 'AREA', (-4.0, -2.8, 1.8), 260, "#B8A8FF", 3.0)
    light("Luz_Contra_Cian", 'AREA', (-1.5, 3.5, 2.8), 600, "#5FF4FF", 2.0, (0, 0, 1.2))
    light("Luz_Contra_Lila", 'AREA', (2.2, 3.0, 1.2), 400, "#9A6BFF", 2.0, (0, 0, 0.7))

    cam_d = bpy.data.cameras.new("Camara")
    cam_d.lens = 85
    cam = bpy.data.objects.new("Camara", cam_d)
    SC.objects.link(cam)
    scene.camera = cam
    tgt = Vector((0, 0, 1.10))
    ang = math.radians(16)
    dist = 6.4
    cam.location = tgt + Vector((math.sin(ang) * dist, -math.cos(ang) * dist, 0.45))
    cam.rotation_euler = (tgt - cam.location).to_track_quat('-Z', 'Y').to_euler()

    # Bloom (Blender 5.x: el compositor es un node group en scene.compositing_node_group,
    # y las opciones del Glare son sockets de entrada, no propiedades)
    try:
        ng = bpy.data.node_groups.new("Comp_Lumi", "CompositorNodeTree")
        ng.interface.new_socket("Image", in_out='OUTPUT', socket_type='NodeSocketColor')
        rl = ng.nodes.new("CompositorNodeRLayers")
        gl = ng.nodes.new("CompositorNodeGlare")
        out = ng.nodes.new("NodeGroupOutput")
        gl.inputs['Type'].default_value = 'Bloom'
        gl.inputs['Threshold'].default_value = 1.0
        gl.inputs['Strength'].default_value = 0.35
        gl.inputs['Size'].default_value = 0.45
        ng.links.new(rl.outputs['Image'], gl.inputs['Image'])
        ng.links.new(gl.outputs['Image'], out.inputs[0])
        scene.compositing_node_group = ng
    except Exception as e:
        print("Bloom no disponible:", e)


def render(name):
    scene.render.filepath = os.path.join(OUT, name)
    bpy.ops.render.render(write_still=True)
    print("RENDER OK", name)


def set_key(ob, name, val):
    ob.data.shape_keys.key_blocks[name].value = val


def aim_bone(name, direction):
    """Orienta el hueso (en espacio armature) para que su eje Y apunte a direction."""
    bpy.context.view_layer.update()
    pb = ARM.pose.bones[name]
    cur = pb.matrix.copy()
    y = cur.to_3x3().col[1].normalized()
    rot = y.rotation_difference(Vector(direction).normalized()).to_matrix().to_4x4()
    h = cur.translation.copy()
    pb.matrix = Matrix.Translation(h) @ rot @ Matrix.Translation(-h) @ cur
    bpy.context.view_layer.update()


def reset_pose():
    for pb in ARM.pose.bones:
        pb.matrix_basis = Matrix.Identity(4)
    for ob in (OB_OJOS, OB_BOCA, OB_CEJAS):
        for kb in ob.data.shape_keys.key_blocks[1:]:
            kb.value = 0.0
    bpy.context.view_layer.update()


setup_render()
bpy.ops.wm.save_as_mainfile(filepath=blend_path, check_existing=False)
print("SAVED", blend_path)

# Exportar solo el rig y sus mallas
for o in scene.objects:
    o.select_set(o == ARM or o.parent == ARM)
try:
    bpy.ops.export_scene.gltf(filepath=glb_path, export_format='GLB', use_selection=True,
                              export_skins=True, export_morph=True, export_apply=False,
                              export_animations=False)
except TypeError as e:
    print("glTF args fallback:", e)
    bpy.ops.export_scene.gltf(filepath=glb_path, export_format='GLB', use_selection=True)
print("EXPORTED", glb_path)

if HACER_RENDER:
    reset_pose()
    render("preview_frente.png")

    set_key(OB_BOCA, "boca_A", 1.0)
    render("preview_boca_A.png")
    reset_pose()

    # Saludo: brazo derecho (lado -X) levantado, antebrazo vertical
    aim_bone('brazo_sup.R', (-0.92, -0.12, 0.40))
    aim_bone('antebrazo.R', (-0.30, -0.18, 1.0))
    set_key(OB_BOCA, "boca_E", 0.6)
    set_key(OB_CEJAS, "cejas_feliz", 1.0)
    render("preview_saludo.png")
    reset_pose()
