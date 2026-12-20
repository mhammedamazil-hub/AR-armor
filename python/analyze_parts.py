"""Analyze helmet island for faceplate seam + leg cross-section profiles for cut planes."""
import struct, json
import numpy as np

path='/home/user/AR-armor/_things/low_poly_iron_man.glb'
with open(path,'rb') as f: data=f.read()
off=12; chunks={}
while off<len(data):
    clen,ctype=struct.unpack('<I4s',data[off:off+8]); chunks[ctype]=data[off+8:off+8+clen]; off+=8+clen
j=json.loads(chunks[b'JSON']); bin_data=chunks[b'BIN\x00']

def acc(i):
    a=j['accessors'][i]; bv=j['bufferViews'][a['bufferView']]
    base=bv.get('byteOffset',0)+a.get('byteOffset',0)
    nc={'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4}[a['type']]
    dt={5126:'<f4',5123:'<u2',5125:'<u4',5121:'<u1'}[a['componentType']]
    return np.frombuffer(bin_data,dtype=np.dtype(dt),count=a['count']*nc,offset=base).reshape(a['count'],nc)

class DSU:
    def __init__(s,n): s.p=list(range(n))
    def find(s,x):
        while s.p[x]!=x: s.p[x]=s.p[s.p[x]]; x=s.p[x]
        return x
    def union(s,a,b):
        ra,rb=s.find(a),s.find(b)
        if ra!=rb: s.p[rb]=ra

def load():
    meshes=[]
    for mi,mesh in enumerate(j['meshes']):
        p=mesh['primitives'][0]
        pos=acc(p['attributes']['POSITION']).astype(np.float64)
        nrm=acc(p['attributes']['NORMAL']).astype(np.float64)
        uv=acc(p['attributes']['TEXCOORD_0']).astype(np.float64)
        tan=acc(p['attributes']['TANGENT']).astype(np.float64) if 'TANGENT' in p['attributes'] else None
        idx=acc(p['indices']).reshape(-1,3).astype(np.int64)
        key=np.round(pos,5); uniq,inv=np.unique(key,axis=0,return_inverse=True)
        dsu=DSU(len(uniq))
        for t in idx: dsu.union(inv[t[0]],inv[t[1]]); dsu.union(inv[t[1]],inv[t[2]])
        roots=np.array([dsu.find(x) for x in range(len(uniq))])
        comp=np.zeros(len(pos),dtype=np.int64); m={}
        for w in range(len(pos)):
            r=roots[inv[w]]
            if r not in m: m[r]=len(m)
            comp[w]=m[r]
        meshes.append(dict(pos=pos,nrm=nrm,uv=uv,tan=tan,idx=idx,comp=comp))
    return meshes

meshes=load()

# body frame
LR=np.array([-0.7945,-0.6073]); LR/=np.linalg.norm(LR)   # left-right axis (x,z)
FR=np.array([-LR[1],LR[0]])  # perpendicular: (0.6073,-0.7945) -> check sign with reactor
if FR[1]>0: FR=-FR           # want front toward -Z-ish: FR=(0.6073,-0.7945)? 
print("LR:",LR.round(4),"FR:",FR.round(4))
# reactor (2.41,1.52) vs body center (2.387,2.224): offset (0.02,-0.70) -> FR must have negative z
if FR[1]>0: FR=-FR
print("FR final:",FR.round(4))

# --- LEG PROFILES ---
for name,ci_mesh in [("RIGHT leg", (0,96)),("LEFT leg",(0,97))]:
    m=meshes[ci_mesh[0]]; mask=m['comp']==ci_mesh[1]
    v=m['pos'][mask]
    ys=np.arange(v[:,1].min(), v[:,1].max(), 0.25)
    print(f"\n{name} y-profile (y, count, radius approx):")
    prof=[]
    for y0 in ys:
        sel=v[(v[:,1]>=y0)&(v[:,1]<y0+0.25)]
        if len(sel)<3: prof.append((y0,0,0)); continue
        # radius: distance from leg axis (approx x,z centroid of whole leg at that y)
        c=sel[:,[0,2]].mean(0)
        r=np.linalg.norm(sel[:,[0,2]]-c,axis=1)
        prof.append((y0,len(sel),r.mean(),r.max()))
    for p in prof:
        if p[1]>0:
            print(f"  y={p[0]:6.2f} n={p[1]:4d} rmean={p[2]:5.2f} rmax={p[3]:5.2f}")

# --- HELMET ISLAND ---
m=meshes[0]; mask=m['comp']==95
v=m['pos'][mask]; n=m['nrm'][mask]
print("\nHELMET c95: y range",v[:,1].min().round(3),v[:,1].max().round(3))
# histogram of y
for y0 in np.arange(5.4,8.4,0.25):
    sel=v[(v[:,1]>=y0)&(v[:,1]<y0+0.25)]
    if len(sel)==0: continue
    # front-ness: project on FR
    f=sel[:,[0,2]]@FR
    print(f"  y={y0:5.2f} n={len(sel):4d} front_min={f.min():6.2f} front_max={f.max():6.2f} front_mean={f.mean():6.2f}")

# front-most silhouette per height (face profile) using FRONT direction
print("\nHELMET front silhouette (max front extent per y band) vs rear:")
for y0 in np.arange(5.4,8.4,0.4):
    sel=v[(v[:,1]>=y0)&(v[:,1]<y0+0.4)]
    if len(sel)==0: continue
    f=sel[:,[0,2]]@FR
    print(f"  y={y0:5.2f}..{y0+0.4:4.1f} front={f.max():6.2f} rear={f.min():6.2f}")

# faceplate candidates: front-facing normals in head region
headc=np.array([1.23,2.69])
fn=n@np.append(FR,0)[:3] if False else n[:,0]*FR[0]+n[:,1]*0+n[:,2]*FR[1]
face_mask=mask & (np.arange(len(m['pos']))>=0)
sel=(m['comp']==95)
front_verts=sel & ((m['pos'][:,[0,2]]@FR) > (headc@FR + 0.2)) & (m['pos'][:,1]<7.9) & (m['pos'][:,1]>5.9)
print("\nfront-lower-head verts:",front_verts.sum(),"of",sel.sum())
fv=m['pos'][front_verts]
if len(fv): print("  bbox:",fv.min(0).round(2),fv.max(0).round(2))
