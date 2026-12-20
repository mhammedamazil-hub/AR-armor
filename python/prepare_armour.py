"""
Stage 1: Split the combined Iron Man GLB into independent armour pieces.

- Parses low_poly_iron_man.glb (3 meshes, 118 connected-component islands).
- Classifies islands into logical armour groups.
- Performs watertight plane cuts (helmet faceplate/neck, legs thigh/knee/shin/boot,
  forearm elbow bands) with full attribute interpolation.
- Computes a model-space skeleton for body attachment.
- Writes website/public/assets/armour.glb (one node per piece) + armour.json metadata.
"""
import struct, json, os, math
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
while not os.path.isdir(os.path.join(ROOT, '_things')) and os.path.dirname(ROOT) != ROOT:
    ROOT = os.path.dirname(ROOT)
SRC = os.path.join(ROOT, '_things', 'low_poly_iron_man.glb')
OUT_DIR = os.path.join(ROOT, 'website', 'public', 'assets')
OUT_GLB = os.path.join(OUT_DIR, 'armour.glb')
OUT_JSON = os.path.join(OUT_DIR, 'armour.json')

# ---------------------------------------------------------------- body frame
LR = np.array([-0.7945, 0.0, -0.6073]); LR /= np.linalg.norm(LR)   # model RIGHT
FR = np.array([0.6073, 0.0, -0.7945]); FR /= np.linalg.norm(FR)     # model FRONT
UP = np.array([0.0, 1.0, 0.0])

# ---------------------------------------------------------------- cut planes
NECK_Y      = 5.70     # below jaw tip (5.82) -> neck ring
FACE_FR     = -1.70    # coronal plane just behind ear discs (-1.78)
KNEE_HI     = -2.75    # thigh | knee band
KNEE_LO     = -3.75    # knee band | shin
ANKLE_Y     = -6.00    # shin | boot
ELBOW_R_Y   = 2.10     # right forearm | elbow band
ELBOW_L_Y   = 2.90     # left forearm  | elbow band

# ---------------------------------------------------------------- load glTF
with open(SRC, 'rb') as f:
    raw = f.read()
off = 12
chunks = {}
while off < len(raw):
    clen, ctype = struct.unpack('<I4s', raw[off:off + 8])
    chunks[ctype] = raw[off + 8:off + 8 + clen]
    off += 8 + clen
SRC_JSON = json.loads(chunks[b'JSON'])
SRC_BIN = chunks[b'BIN\x00']

CT = {5126: '<f4', 5123: '<u2', 5125: '<u4', 5121: '<u1', 5120: '<i1', 5122: '<i2'}
NT = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}


def read_acc(i):
    a = SRC_JSON['accessors'][i]
    bv = SRC_JSON['bufferViews'][a['bufferView']]
    base = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
    nc = NT[a['type']]
    arr = np.frombuffer(SRC_BIN, dtype=np.dtype(CT[a['componentType']]),
                        count=a['count'] * nc, offset=base)
    return arr.reshape(a['count'], nc)


class DSU:
    def __init__(s, n):
        s.p = list(range(n))

    def find(s, x):
        while s.p[x] != x:
            s.p[x] = s.p[s.p[x]]
            x = s.p[x]
        return x

    def union(s, a, b):
        ra, rb = s.find(a), s.find(b)
        if ra != rb:
            s.p[rb] = ra


class MeshData:
    """Per-source-mesh arrays that plane cuts can append to."""

    def __init__(self, mi, mesh_json):
        p = mesh_json['primitives'][0]
        self.mi = mi
        self.material = p['material']
        self.pos = read_acc(p['attributes']['POSITION']).astype(np.float64)
        self.nrm = read_acc(p['attributes']['NORMAL']).astype(np.float64)
        self.uv = read_acc(p['attributes']['TEXCOORD_0']).astype(np.float64)
        self.tan = (read_acc(p['attributes']['TANGENT']).astype(np.float64)
                    if 'TANGENT' in p['attributes'] else None)
        self.idx = read_acc(p['indices']).reshape(-1, 3).astype(np.int64)
        # connected components (welded by position)
        key = np.round(self.pos, 5)
        uniq, inv = np.unique(key, axis=0, return_inverse=True)
        dsu = DSU(len(uniq))
        for t in self.idx:
            dsu.union(inv[t[0]], inv[t[1]])
            dsu.union(inv[t[1]], inv[t[2]])
        roots = np.array([dsu.find(x) for x in range(len(uniq))])
        self.comp = np.zeros(len(self.pos), dtype=np.int64)
        m = {}
        for w in range(len(self.pos)):
            r = roots[inv[w]]
            if r not in m:
                m[r] = len(m)
            self.comp[w] = m[r]
        self.ncomps = len(m)

    def new_vertex(self, pos, nrm, uv, tan):
        self.pos = np.vstack([self.pos, pos.reshape(1, 3)])
        self.nrm = np.vstack([self.nrm, nrm.reshape(1, 3)])
        self.uv = np.vstack([self.uv, uv.reshape(1, 2)])
        if self.tan is not None:
            t = tan.reshape(1, 4) if tan is not None else np.zeros((1, 4))
            self.tan = np.vstack([self.tan, t])
        return len(self.pos) - 1


MESHES = [MeshData(i, m) for i, m in enumerate(SRC_JSON['meshes'])]
# global component ids: mesh0 -> 0..98, mesh1 -> 99..112, mesh2 -> 113..117
COMP_OFFSET = [0]
for m in MESHES:
    COMP_OFFSET.append(COMP_OFFSET[-1] + m.ncomps)

# tri -> component (global) per mesh
def tri_comps(md):
    return md.comp[md.idx[:, 0]]


# ---------------------------------------------------------------- cuts
def cut_triangles(md, tri_list, normal, offset):
    """Split triangles by plane  n·p - offset >= 0 (above) vs < 0 (below).

    Straddling triangles are split with interpolated attributes; intersection
    points are cached per edge so both sides share identical vertices
    (watertight, no cracks). Returns (above_tri_indices, below_tri_indices)
    as NEW triangle index triples appended to md.
    """
    normal = np.asarray(normal, dtype=np.float64)
    nrm = normal / np.linalg.norm(normal)
    cache = {}
    above, below = [], []

    def plane_d(vi):
        return float(md.pos[vi] @ nrm - offset)

    def interp(va, vb):
        key = (va, vb) if va < vb else (vb, va)
        if key in cache:
            return cache[key]
        da, db = plane_d(key[0]), plane_d(key[1])
        t = da / (da - db)  # da on one side, db opposite; t in (0,1)
        p = md.pos[key[0]] + t * (md.pos[key[1]] - md.pos[key[0]])
        n = md.nrm[key[0]] + t * (md.nrm[key[1]] - md.nrm[key[0]])
        n = n / (np.linalg.norm(n) or 1.0)
        u = md.uv[key[0]] + t * (md.uv[key[1]] - md.uv[key[0]])
        tg = None
        if md.tan is not None:
            tg = md.tan[key[0]] + t * (md.tan[key[1]] - md.tan[key[0]])
            tg[:3] = tg[:3] / (np.linalg.norm(tg[:3]) or 1.0)
        vi = md.new_vertex(p, n, u, tg)
        cache[key] = vi
        return vi

    for (a, b, c) in tri_list:
        da, db, dc = plane_d(a), plane_d(b), plane_d(c)
        eps = 1e-9
        sa = da >= -eps
        sb = db >= -eps
        sc = dc >= -eps
        if sa and sb and sc:
            above.append((a, b, c))
            continue
        if (not sa) and (not sb) and (not sc):
            below.append((a, b, c))
            continue
        # straddling: walk the triangle, emitting both polygons
        verts = [(a, da), (b, db), (c, dc)]
        poly_above, poly_below = [], []
        for i in range(3):
            vi, di = verts[i]
            vj, dj = verts[(i + 1) % 3]
            if di >= -eps:
                poly_above.append(vi)
            else:
                poly_below.append(vi)
            if (di > eps and dj < -eps) or (di < -eps and dj > eps):
                xi = interp(vi, vj)
                poly_above.append(xi)
                poly_below.append(xi)
            # vertices exactly on the plane are appended to both polys above
        def fan(poly, out):
            if len(poly) < 3:
                return
            for k in range(1, len(poly) - 1):
                out.append((poly[0], poly[k], poly[k + 1]))
        # de-dup consecutive duplicates (on-plane vertices)
        def dedup(poly):
            r = []
            for v in poly:
                if not r or r[-1] != v:
                    r.append(v)
            if len(r) > 1 and r[0] == r[-1]:
                r.pop()
            return r
        fan(dedup(poly_above), above)
        fan(dedup(poly_below), below)
    return above, below


def split_by_y(md, tri_list, y):
    return cut_triangles(md, tri_list, (0, 1, 0), y)


def split_by_fr(md, tri_list, fr_offset):
    return cut_triangles(md, tri_list, FR, fr_offset)


# ---------------------------------------------------------------- piece table
def all_triangles(md):
    return [tuple(t) for t in md.idx]


def tris_of_comp(md, ci):
    mask = tri_comps(md) == ci
    return [tuple(t) for t in md.idx[mask]]


PIECES = []  # {id, group, side, bone, wave, sources:[(mesh, tris)], k}


def add_piece(pid, group, side, bone, wave, sources, k=1.05):
    PIECES.append(dict(id=pid, group=group, side=side, bone=bone, wave=wave,
                       sources=sources, k=k))


# hand finger islands: distance rule
m0 = MESHES[0]
hand_r_center = np.array([0.10, 0.50, 0.45])
hand_l_center = np.array([4.85, 1.05, 4.15])
EXPLICIT_M0 = {0, 44, 45, 46, 93, 94, 95, 96, 97, 98}
hand_r_tris, hand_l_tris = [], []
for ci in range(m0.ncomps):
    if ci in EXPLICIT_M0:
        continue
    vmask = m0.comp == ci
    ctr = m0.pos[vmask].mean(0)
    dr = np.linalg.norm(ctr - hand_r_center)
    dl = np.linalg.norm(ctr - hand_l_center)
    assert min(dr, dl) < 1.8, f"unclassified m0 comp {ci} at {ctr}"
    (hand_r_tris if dr < dl else hand_l_tris).extend(tris_of_comp(m0, ci))

# ---- helmet: cut neck then faceplate   (split returns ABOVE, BELOW)
helmet_tris = tris_of_comp(m0, 95)
head_tris, neck_tris = split_by_y(m0, helmet_tris, NECK_Y)
face_tris, shell_tris = split_by_fr(m0, head_tris, FACE_FR)
shell_tris = shell_tris + tris_of_comp(m0, 93) + tris_of_comp(m0, 94)   # ears
eye_tris = tris_of_comp(MESHES[2], 3) + tris_of_comp(MESHES[2], 4)      # eyes

# ---- legs   (split returns ABOVE, BELOW)
def leg_pieces(md, ci, side):
    tris = tris_of_comp(md, ci)
    rest, boot = split_by_y(md, tris, ANKLE_Y)       # y >= ANKLE -> rest, below -> boot
    rest2, shin = split_by_y(md, rest, KNEE_LO)      # above KNEE_LO -> rest2, below -> shin
    thigh, knee = split_by_y(md, rest2, KNEE_HI)     # above KNEE_HI -> thigh, below -> knee
    return thigh, knee, shin, boot

r_thigh, r_knee, r_shin, r_boot = leg_pieces(m0, 96, 'right')
l_thigh, l_knee, l_shin, l_boot = leg_pieces(m0, 97, 'left')

# ---- forearms / elbows
m1 = MESHES[1]
rf_tris = tris_of_comp(m1, 5)
r_elbow, r_fore = split_by_y(m1, rf_tris, ELBOW_R_Y)
lf_tris = tris_of_comp(m1, 2)
l_elbow, l_fore = split_by_y(m1, lf_tris, ELBOW_L_Y)

# ---- explicit m1 / m2 assignments
def ct(mi, ci):
    return tris_of_comp(MESHES[mi], ci)

add_piece('helmet_shell',   'helmet',  'center', 'head',       6, [(0, shell_tris)], k=1.06)
add_piece('faceplate',      'helmet',  'center', 'head',       6, [(0, face_tris), (2, eye_tris)], k=1.06)
add_piece('helmet_rear',    'helmet',  'center', 'head',       6, [(0, ct(0, 45))], k=1.06)
add_piece('neck',           'helmet',  'center', 'torso',      5, [(0, neck_tris)], k=1.10)
add_piece('chest',          'torso',   'center', 'torso',      1, [(1, ct(1, 13)), (0, ct(0, 44))], k=1.05)
add_piece('arc_reactor',    'torso',   'center', 'torso',      1, [(2, ct(2, 1))], k=1.0)
add_piece('back',           'torso',   'center', 'torso',      1, [(1, ct(1, 9)), (0, ct(0, 98))], k=1.05)
add_piece('abdomen',        'torso',   'center', 'torso',      0, [(1, ct(1, 12))], k=1.07)
add_piece('rib_left',       'torso',   'left',   'torso',      1, [(1, ct(1, 10))], k=1.08)
add_piece('rib_right',      'torso',   'right',  'torso',      1, [(1, ct(1, 11))], k=1.08)
add_piece('waist_left',     'torso',   'left',   'torso',      0, [(1, ct(1, 8))], k=1.08)
add_piece('waist_right',    'torso',   'right',  'torso',      0, [(1, ct(1, 7))], k=1.08)
add_piece('pelvis',         'torso',   'center', 'torso',      0, [(1, ct(1, 6))], k=1.07)
add_piece('shoulder_left',  'arm',     'left',   'upperarm_l', 2, [(1, ct(1, 1))], k=1.10)
add_piece('shoulder_right', 'arm',     'right',  'upperarm_r', 2, [(1, ct(1, 4))], k=1.10)
add_piece('upperarm_left',  'arm',     'left',   'upperarm_l', 2, [(1, ct(1, 3))], k=1.10)
add_piece('upperarm_right', 'arm',     'right',  'upperarm_r', 2, [(1, ct(1, 0))], k=1.10)
add_piece('elbow_left',     'arm',     'left',   'forearm_l',  3, [(1, l_elbow)], k=1.12)
add_piece('forearm_left',   'arm',     'left',   'forearm_l',  3, [(1, l_fore)], k=1.12)
add_piece('elbow_right',    'arm',     'right',  'forearm_r',  3, [(1, r_elbow)], k=1.12)
add_piece('forearm_right',  'arm',     'right',  'forearm_r',  3, [(1, r_fore)], k=1.12)
add_piece('hand_left',      'hand',    'left',   'hand_l',     4,
          [(0, ct(0, 0) + hand_l_tris), (2, ct(2, 0))], k=1.10)
add_piece('hand_right',     'hand',    'right',  'hand_r',     4,
          [(0, ct(0, 46) + hand_r_tris), (2, ct(2, 2))], k=1.10)
add_piece('thigh_left',     'leg',     'left',   'thigh_l',    4, [(0, l_thigh)], k=1.09)
add_piece('knee_left',      'leg',     'left',   'shin_l',     4, [(0, l_knee)], k=1.12)
add_piece('shin_left',      'leg',     'left',   'shin_l',     5, [(0, l_shin)], k=1.10)
add_piece('boot_left',      'leg',     'left',   'foot_l',     5, [(0, l_boot)], k=1.10)
add_piece('thigh_right',    'leg',     'right',  'thigh_r',    4, [(0, r_thigh)], k=1.09)
add_piece('knee_right',     'leg',     'right',  'shin_r',     4, [(0, r_knee)], k=1.12)
add_piece('shin_right',     'leg',     'right',  'shin_r',     5, [(0, r_shin)], k=1.10)
add_piece('boot_right',     'leg',     'right',  'foot_r',     5, [(0, r_boot)], k=1.10)

# ---------------------------------------------------------------- coverage check (area-preserving)
def tri_area(pos, tris):
    if not tris:
        return 0.0
    t = np.array(tris, dtype=np.int64).reshape(-1, 3)
    a, b, c = pos[t[:, 0]], pos[t[:, 1]], pos[t[:, 2]]
    return float(np.linalg.norm(np.cross(b - a, c - a), axis=1).sum() / 2)

assigned_area = {0: 0.0, 1: 0.0, 2: 0.0}
assigned_count = {0: 0, 1: 0, 2: 0}
for p in PIECES:
    for mi, tris in p['sources']:
        assigned_area[mi] += tri_area(MESHES[mi].pos, tris)
        assigned_count[mi] += len(tris)
for mi, md in enumerate(MESHES):
    orig = tri_area(md.pos, [tuple(t) for t in md.idx])
    err = abs(assigned_area[mi] - orig) / max(orig, 1e-9)
    print(f"mesh{mi}: area {assigned_area[mi]:.5f} vs original {orig:.5f} "
          f"(rel err {err:.2e}), out tris {assigned_count[mi]}/{len(md.idx)}")
    assert err < 1e-5, f"mesh {mi} area mismatch - geometry lost!"

# ---------------------------------------------------------------- skeleton joints
def comp_vertices(md, ci):
    m = np.zeros(len(md.pos), dtype=bool)
    n = min(len(md.comp), len(md.pos))
    m[:n] = md.comp[:n] == ci
    return md.pos[m]


def tris_verts(md, tris):
    if not tris:
        return np.zeros((0, 3))
    idx = np.array(tris, dtype=np.int64).reshape(-1)
    return md.pos[idx]


def centroid(pts):
    return pts.mean(0) if len(pts) else np.zeros(3)


# piece centroids (model space) from final geometry
piece_geo = {}
for p in PIECES:
    allp = []
    for mi, tris in p['sources']:
        if tris:
            allp.append(tris_verts(MESHES[mi], tris))
    if not allp:
        raise SystemExit(f"EMPTY PIECE: {p['id']}")
    V = np.vstack(allp)
    piece_geo[p['id']] = dict(center=V.mean(0), min=V.min(0), max=V.max(0),
                              tris=sum(len(t) for _, t in p['sources']),
                              nverts=len(V))

# joints
def top_band(md, ci, y_hi, y_lo=None):
    v = comp_vertices(md, ci)
    if y_lo is None:
        return v[v[:, 1] >= y_hi]
    return v[(v[:, 1] >= y_lo) & (v[:, 1] <= y_hi)]

def bot_band(md, ci, y_lo, y_hi=None):
    v = comp_vertices(md, ci)
    if y_hi is None:
        return v[v[:, 1] <= y_lo]
    return v[(v[:, 1] <= y_hi) & (v[:, 1] >= y_lo)]

J = {}
# upper arms (m1 comps 3=L, 0=R): top = shoulder, bottom = elbow end
J['shoulder_l'] = centroid(top_band(m1, 3, 5.0))
J['shoulder_r'] = centroid(top_band(m1, 0, 4.6))
J['upperarm_l_bottom'] = centroid(bot_band(m1, 3, 2.8))
J['upperarm_r_bottom'] = centroid(bot_band(m1, 0, 2.3))
# forearms: top band = elbow end, bottom = wrist
J['forearm_l_top'] = centroid(top_band(m1, 2, 3.4))
J['forearm_r_top'] = centroid(top_band(m1, 5, 2.7))
J['wrist_l'] = centroid(bot_band(m1, 2, 0.7))
J['wrist_r'] = centroid(bot_band(m1, 5, -0.1))
# elbows: midpoint of upperarm bottom and forearm top
J['elbow_l'] = (J['upperarm_l_bottom'] + J['forearm_l_top']) / 2
J['elbow_r'] = (J['upperarm_r_bottom'] + J['forearm_r_top']) / 2
# palms = emissive repulsor centres
J['palm_l'] = centroid(comp_vertices(MESHES[2], 0))
J['palm_r'] = centroid(comp_vertices(MESHES[2], 2))
# legs
J['hip_l'] = centroid(top_band(m0, 97, 1.0))
J['hip_r'] = centroid(top_band(m0, 96, 1.0))
legL = comp_vertices(m0, 97)
legR = comp_vertices(m0, 96)
J['knee_l'] = centroid(legL[(legL[:, 1] >= -3.75) & (legL[:, 1] <= -2.75)])
J['knee_r'] = centroid(legR[(legR[:, 1] >= -3.75) & (legR[:, 1] <= -2.75)])
J['ankle_l'] = centroid(legL[(legL[:, 1] >= -6.4) & (legL[:, 1] <= -5.6)])
J['ankle_r'] = centroid(legR[(legR[:, 1] >= -6.4) & (legR[:, 1] <= -5.6)])
J['foot_l'] = piece_geo['boot_left']['center']
J['foot_r'] = piece_geo['boot_right']['center']
# torso / head
J['shoulder_mid'] = (J['shoulder_l'] + J['shoulder_r']) / 2
J['hip_mid'] = (J['hip_l'] + J['hip_r']) / 2
J['neck_base'] = piece_geo['neck']['center']
J['head_center'] = piece_geo['helmet_shell']['center']
J['chest_center'] = piece_geo['chest']['center']

# ---------------------------------------------------------------- bone frames
def bone_frame(P, D, ref):
    P = np.asarray(P, dtype=np.float64)
    D = np.asarray(D, dtype=np.float64)
    Y = D - P
    n = np.linalg.norm(Y)
    Y = Y / (n or 1.0)
    ref = np.asarray(ref, dtype=np.float64)
    X = np.cross(Y, ref)
    if np.linalg.norm(X) < 1e-3:
        X = np.cross(Y, UP)
    X /= np.linalg.norm(X)
    Z = np.cross(X, Y)
    Z /= np.linalg.norm(Z)
    M = np.eye(4)
    M[:3, 0] = X
    M[:3, 1] = Y
    M[:3, 2] = Z
    M[:3, 3] = P
    return M


# head bone: clean anatomical axis (shoulder mid -> crown), not the neck-ring centroid
_head_parts = [piece_geo[k] for k in ('helmet_shell', 'faceplate', 'helmet_rear')]
_hmin = np.min([p['min'] for p in _head_parts], axis=0)
_hmax = np.max([p['max'] for p in _head_parts], axis=0)
HEAD_TOP = np.array([(_hmin[0] + _hmax[0]) / 2, _hmax[1], (_hmin[2] + _hmax[2]) / 2])
HEAD_P = J['shoulder_mid'] + np.array([0.0, 0.4, 0.0])
# runtime reconstruction fractions (see tracking/skeleton.ts)
EAR_SHOULDER_FRAC = 0.50   # head_top  = earMid + FRAC*(earMid - shoulderMid)
SHOULDER_HEAD_FRAC = round(float(0.4 / (HEAD_TOP[1] - J['shoulder_mid'][1])), 4)

# bone -> (P, D, ref) in model space
BONES = {
    'head':       (HEAD_P, HEAD_TOP, FR),
    'torso':      (J['shoulder_mid'], J['hip_mid'], FR),
    'upperarm_l': (J['shoulder_l'], J['elbow_l'], FR),
    'upperarm_r': (J['shoulder_r'], J['elbow_r'], FR),
    'forearm_l':  (J['elbow_l'], J['wrist_l'], FR),
    'forearm_r':  (J['elbow_r'], J['wrist_r'], FR),
    'hand_l':     (J['wrist_l'], J['palm_l'], FR),
    'hand_r':     (J['wrist_r'], J['palm_r'], FR),
    'thigh_l':    (J['hip_l'], J['knee_l'], FR),
    'thigh_r':    (J['hip_r'], J['knee_r'], FR),
    'shin_l':     (J['knee_l'], J['ankle_l'], FR),
    'shin_r':     (J['knee_r'], J['ankle_r'], FR),
    'foot_l':     (J['ankle_l'], J['foot_l'], FR),
    'foot_r':     (J['ankle_r'], J['foot_r'], FR),
}
BONES_MODEL = {k: bone_frame(*v) for k, v in BONES.items()}

# ---------------------------------------------------------------- write GLB
def align4(n):
    return (n + 3) & ~3


buffer_parts = []
cursor = 0
accessors = []
buffer_views = []


def add_view(data_bytes, target=None):
    global cursor
    pad = align4(cursor) - cursor
    if pad:
        buffer_parts.append(b'\x00' * pad)
        cursor += pad
    start = cursor
    buffer_parts.append(data_bytes)
    cursor += len(data_bytes)
    bv = {'buffer': 0, 'byteOffset': start, 'byteLength': len(data_bytes)}
    buffer_views.append(bv)
    return len(buffer_views) - 1


def add_acc(arr, ctype, atype, with_minmax=False):
    arr = np.ascontiguousarray(arr)
    bv = add_view(arr.tobytes())
    a = {'bufferView': bv, 'componentType': ctype, 'count': len(arr), 'type': atype}
    if with_minmax:
        a['min'] = [float(x) for x in arr.min(0)]
        a['max'] = [float(x) for x in arr.max(0)]
    accessors.append(a)
    return len(accessors) - 1


# copy image blobs into the new buffer (material/texture refs stay identical)
src_images = SRC_JSON.get('images', [])
new_image_views = []
for im in src_images:
    bvv = SRC_JSON['bufferViews'][im['bufferView']]
    o = bvv.get('byteOffset', 0)
    data = SRC_BIN[o:o + bvv['byteLength']]
    new_image_views.append(add_view(data))

nodes = []
meshes_out = []
piece_meta = []

for p in PIECES:
    # gather triangles per source mesh, compact vertices
    mesh_entries = []
    total_tris = 0
    for mi, tris in p['sources']:
        if not tris:
            continue
        md = MESHES[mi]
        tri_arr = np.array(tris, dtype=np.int64).reshape(-1, 3)
        used = np.unique(tri_arr)
        remap = -np.ones(len(md.pos), dtype=np.int64)
        remap[used] = np.arange(len(used))
        new_idx = remap[tri_arr]
        pos = md.pos[used]
        nrm = md.nrm[used]
        uv = md.uv[used]
        tan = md.tan[used] if md.tan is not None else None
        # normalise normals
        ln = np.linalg.norm(nrm, axis=1, keepdims=True)
        ln[ln == 0] = 1
        nrm = nrm / ln
        acc_pos = add_acc(pos.astype('<f4'), 5126, 'VEC3', with_minmax=True)
        acc_nrm = add_acc(nrm.astype('<f4'), 5126, 'VEC3')
        acc_uv = add_acc(uv.astype('<f4'), 5126, 'VEC2')
        accs = {'POSITION': acc_pos, 'NORMAL': acc_nrm, 'TEXCOORD_0': acc_uv}
        if tan is not None:
            tn = tan.copy()
            ln = np.linalg.norm(tn[:, :3], axis=1, keepdims=True)
            ln[ln == 0] = 1
            tn[:, :3] = tn[:, :3] / ln
            accs['TANGENT'] = add_acc(tn.astype('<f4'), 5126, 'VEC4')
        if len(used) <= 65535:
            idx_arr = new_idx.astype('<u2').ravel()
            ict = 5123
        else:
            idx_arr = new_idx.astype('<u4').ravel()
            ict = 5125
        acc_idx = add_acc(idx_arr, ict, 'SCALAR')
        mesh_entries.append(dict(accs=accs, acc_idx=acc_idx,
                                 material=md.material, n_idx=len(idx_arr)))
        total_tris += len(tris)
    # glTF mesh (usually 1 primitive; merge multi-mesh pieces as multi-primitive)
    prims = []
    for e in mesh_entries:
        prims.append(dict(attributes=e['accs'], indices=e['acc_idx'],
                          material=e['material']))
    meshes_out.append(dict(name=p['id'], primitives=prims))
    nodes.append(dict(name=p['id'], mesh=len(meshes_out) - 1))
    piece_meta.append(dict(
        id=p['id'], group=p['group'], side=p['side'], bone=p['bone'],
        wave=p['wave'], k=p['k'], tris=total_tris,
        center=[round(float(x), 5) for x in piece_geo[p['id']]['center']],
        bbox={'min': [round(float(x), 5) for x in piece_geo[p['id']]['min']],
              'max': [round(float(x), 5) for x in piece_geo[p['id']]['max']]},
    ))

out_json = {
    'asset': {'version': '2.0', 'generator': 'prepare_armour.py',
              'extras': SRC_JSON['asset'].get('extras', {})},
    'scene': 0,
    'scenes': [{'name': 'armour', 'nodes': list(range(len(nodes)))}],
    'nodes': nodes,
    'meshes': meshes_out,
    'accessors': accessors,
    'bufferViews': buffer_views,
    'buffers': [{'byteLength': None}],
    'materials': SRC_JSON['materials'],
    'textures': SRC_JSON['textures'],
    'samplers': SRC_JSON['samplers'],
    'images': [dict(m, bufferView=v) for m, v in zip(src_images, new_image_views)],
}
out_json['buffers'][0]['byteLength'] = cursor

bin_blob = b''.join(buffer_parts)
js = json.dumps(out_json, separators=(',', ':')).encode('utf-8')
pad = (4 - len(js) % 4) % 4
js += b' ' * pad
bin_pad = (4 - len(bin_blob) % 4) % 4
bin_blob += b'\x00' * bin_pad
total = 12 + 8 + len(js) + 8 + len(bin_blob)
glb = struct.pack('<4sII', b'glTF', 2, total)
glb += struct.pack('<I4s', len(js), b'JSON') + js
glb += struct.pack('<I4s', len(bin_blob), b'BIN\x00') + bin_blob

os.makedirs(OUT_DIR, exist_ok=True)
with open(OUT_GLB, 'wb') as f:
    f.write(glb)
print(f"wrote {OUT_GLB} ({len(glb)} bytes, {len(PIECES)} pieces)")

# ---------------------------------------------------------------- metadata JSON
V_all = np.vstack([MESHES[i].pos for i in range(len(MESHES))])
model_meta = {
    'source': {
        'repo': 'https://github.com/mhammedamazil-hub/Things',
        'file': 'low_poly_iron_man.glb',
        'title': SRC_JSON['asset'].get('extras', {}).get('title'),
        'author': SRC_JSON['asset'].get('extras', {}).get('author'),
        'license': SRC_JSON['asset'].get('extras', {}).get('license'),
        'originalMeshes': [m['name'] for m in SRC_JSON['meshes']],
        'materials': [m['name'] for m in SRC_JSON['materials']],
        'triangles': int(sum(len(m.idx) for m in MESHES)),
        'islands': int(sum(m.ncomps for m in MESHES)),
        'skins': 0, 'animations': 0,
    },
    'frame': {
        'up': [0, 1, 0],
        'right': [round(float(x), 6) for x in LR],
        'forward': [round(float(x), 6) for x in FR],
        'height': round(float(V_all[:, 1].max() - V_all[:, 1].min()), 4),
        'bounds': {'min': [round(float(x), 4) for x in V_all.min(0)],
                   'max': [round(float(x), 4) for x in V_all.max(0)]},
    },
    'joints': {k: [round(float(x), 5) for x in v] for k, v in J.items()},
    'bones': {k: {'P': [round(float(x), 5) for x in v[0]],
                  'D': [round(float(x), 5) for x in v[1]]}
              for k, v in BONES.items()},
    'bonesModel': {k: [[round(float(x), 6) for x in row] for row in M]
                   for k, M in BONES_MODEL.items()},
    'pieces': piece_meta,
    'cutPlanes': {'neckY': NECK_Y, 'faceFR': FACE_FR,
                  'kneeHi': KNEE_HI, 'kneeLo': KNEE_LO, 'ankleY': ANKLE_Y,
                  'elbowR': ELBOW_R_Y, 'elbowL': ELBOW_L_Y},
    'headBone': {'earShoulderFrac': EAR_SHOULDER_FRAC,
                 'shoulderHeadFrac': SHOULDER_HEAD_FRAC},
}
with open(OUT_JSON, 'w') as f:
    json.dump(model_meta, f, indent=1)
print(f"wrote {OUT_JSON}")

# ---------------------------------------------------------------- report
print("\n=== PIECES ===")
for pm in piece_meta:
    c = pm['center']
    print(f"  {pm['id']:16s} bone={pm['bone']:11s} wave={pm['wave']} "
          f"tris={pm['tris']:5d} center=({c[0]:6.2f},{c[1]:6.2f},{c[2]:6.2f})")
