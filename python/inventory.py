"""Full connected-component inventory with centroids + body-axis estimate."""
import struct, json, sys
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

rows=[]
for mi,mesh in enumerate(j['meshes']):
    p=mesh['primitives'][0]
    pos=acc(p['attributes']['POSITION']).astype(np.float64)
    idx=acc(p['indices']).reshape(-1,3).astype(np.int64)
    key=np.round(pos,5); uniq,inv=np.unique(key,axis=0,return_inverse=True)
    dsu=DSU(len(uniq))
    for t in idx: dsu.union(inv[t[0]],inv[t[1]]); dsu.union(inv[t[1]],inv[t[2]])
    roots=np.array([dsu.find(x) for x in range(len(uniq))])
    comp_of=np.zeros(len(pos),dtype=np.int64); m={}
    for w in range(len(pos)):
        r=roots[inv[w]]
        if r not in m: m[r]=len(m)
        comp_of[w]=m[r]
    ncomp=len(m)
    tri_comp=comp_of[idx[:,0]]
    for ci in range(ncomp):
        vmask=comp_of==ci
        v=pos[vmask]
        tcount=int((tri_comp==ci).sum())
        rows.append(dict(mesh=mi,comp=ci,tris=tcount,nverts=int(vmask.sum()),
            mn=v.min(0),mx=v.max(0),c=v.mean(0)))

# PCA of full cloud for body axes (XZ plane yaw)
allv=np.vstack([r['mn'] for r in rows]+[r['mx'] for r in rows])
V=[]
for mi,mesh in enumerate(j['meshes']):
    p=mesh['primitives'][0]; V.append(acc(p['attributes']['POSITION']).astype(np.float64))
V=np.vstack(V)
xz=V[:,[0,2]]; ctr=xz.mean(0); xzc=xz-ctr
cov=xzc.T@xzc/len(xzc)
w,eig=np.linalg.eigh(cov)
major=eig[:,np.argmax(w)]
print("XZ PCA major axis (left-right):",major.round(4),"eigen:",w.round(3))
print("body center (x,z):",ctr.round(3))
print("y range:",V[:,1].min().round(3),V[:,1].max().round(3))

# front axis: use emissive comps (eyes + reactor) relative to body center
print("\n--- ALL", len(rows), "COMPONENTS ---")
rows.sort(key=lambda r:(-r['tris']))
for i,r in enumerate(rows):
    print(f"{i:3d} m{r['mesh']} c{r['comp']:3d} tris={r['tris']:5d} nv={r['nverts']:5d} "
          f"c=({r['c'][0]:6.2f},{r['c'][1]:6.2f},{r['c'][2]:6.2f}) "
          f"sz=({r['mx'][0]-r['mn'][0]:5.2f},{r['mx'][1]-r['mn'][1]:5.2f},{r['mx'][2]-r['mn'][2]:5.2f})")
