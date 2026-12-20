"""Inspect a GLB: per-mesh bounds and connected-component islands (welded by position)."""
import struct, json, sys
import numpy as np

path = sys.argv[1] if len(sys.argv) > 1 else '/home/user/AR-armor/_things/low_poly_iron_man.glb'

with open(path, 'rb') as f:
    data = f.read()
off = 12
chunks = {}
while off < len(data):
    clen, ctype = struct.unpack('<I4s', data[off:off+8])
    chunks[ctype] = data[off+8:off+8+clen]
    off += 8 + clen
j = json.loads(chunks[b'JSON'])
bin_data = chunks[b'BIN\x00']

def get_accessor(i):
    a = j['accessors'][i]
    bv = j['bufferViews'][a['bufferView']]
    base = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
    ncomp = {'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4,'MAT4':16}[a['type']]
    dt = {5126:'<f4',5123:'<u2',5125:'<u4',5121:'<u1',5120:'<i1',5122:'<i2'}[a['componentType']]
    arr = np.frombuffer(bin_data, dtype=np.dtype(dt), count=a['count']*ncomp, offset=base)
    return arr.reshape(a['count'], ncomp)

class DSU:
    def __init__(s, n): s.p = list(range(n)); s.r = [0]*n
    def find(s, x):
        while s.p[x] != x:
            s.p[x] = s.p[s.p[x]]; x = s.p[x]
        return x
    def union(s, a, b):
        ra, rb = s.find(a), s.find(b)
        if ra == rb: return
        if s.r[ra] < s.r[rb]: ra, rb = rb, ra
        s.p[rb] = ra
        if s.r[ra] == s.r[rb]: s.r[ra] += 1

def analyze_mesh(mi, mesh):
    prim = mesh['primitives'][0]
    pos = get_accessor(prim['attributes']['POSITION']).astype(np.float64)
    idx = get_accessor(prim['indices']).reshape(-1, 3).astype(np.int64)
    # weld by rounded position
    key = np.round(pos, 5)
    uniq, inv = np.unique(key, axis=0, return_inverse=True)
    n = len(uniq)
    dsu = DSU(n)
    for tri in idx:
        a, b, c = inv[tri[0]], inv[tri[1]], inv[tri[2]]
        dsu.union(a, b); dsu.union(b, c)
    roots = np.array([dsu.find(x) for x in range(n)])
    comps = {}
    for w in range(n):
        comps.setdefault(roots[w], []).append(w)
    out = []
    for root, verts in comps.items():
        v = uniq[verts]
        # faces in component
        mask = np.array([roots[inv[t[0]]] == root for t in idx])
        out.append(dict(nverts=len(verts), ntris=int(mask.sum()),
                        mn=v.min(0).tolist(), mx=v.max(0).tolist()))
    out.sort(key=lambda c: -c['ntris'])
    return pos, idx, out

for mi, mesh in enumerate(j['meshes']):
    pos, idx, comps = analyze_mesh(mi, mesh)
    mat = j['materials'][j['meshes'][mi]['primitives'][0]['material']]['name']
    print(f"\n=== mesh[{mi}] {mesh['name']!r} mat={mat!r} tris={len(idx)} verts={len(pos)} ===")
    print(f"  bbox min={pos.min(0).round(3).tolist()} max={pos.max(0).round(3).tolist()}")
    print(f"  connected components: {len(comps)}")
    for ci, c in enumerate(comps[:40]):
        print(f"   comp{ci}: tris={c['ntris']:6d} verts={c['nverts']:6d} "
              f"y=[{c['mn'][1]:7.3f},{c['mx'][1]:7.3f}] "
              f"x=[{c['mn'][0]:7.3f},{c['mx'][0]:7.3f}] "
              f"z=[{c['mn'][2]:7.3f},{c['mx'][2]:7.3f}]")
    if len(comps) > 40:
        print(f"   ... {len(comps)-40} more small comps")
