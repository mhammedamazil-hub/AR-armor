"""Robust leg/arm profile: intersection-point radius stats per y (winding-independent)."""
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

meshes=[]
for mi,mesh in enumerate(j['meshes']):
    p=mesh['primitives'][0]
    pos=acc(p['attributes']['POSITION']).astype(np.float64)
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
    meshes.append(dict(pos=pos,idx=idx,comp=comp))

def profile(mesh, ci, ys):
    pos=mesh['pos']; idx=mesh['idx']; comp=mesh['comp']
    tris=idx[comp[idx[:,0]]==ci]
    A=pos[tris[:,0]]; B=pos[tris[:,1]]; C=pos[tris[:,2]]
    out=[]
    for y0 in ys:
        pts=[]
        for k in range(len(tris)):
            a,b,c=A[k],B[k],C[k]
            da,db,dc=a[1]-y0,b[1]-y0,c[1]-y0
            if (da>0)==(db>0)==(dc>0): continue
            if (da<0)==(db<0)==(dc<0): continue
            for (p,q,dp,dq) in ((a,b,da,db),(b,c,db,dc),(c,a,dc,da)):
                if dp==0: pts.append(p)
                if (dp>0)!=(dq>0) and dp!=dq:
                    t=dp/(dp-dq); pts.append(p+t*(q-p))
        if len(pts)<3: out.append((y0,0,0,0,0)); continue
        P=np.unique(np.round(np.array(pts),6),axis=0)
        ctr=P[:,[0,2]].mean(0)
        r=np.linalg.norm(P[:,[0,2]]-ctr,axis=1)
        out.append((y0,len(P),r.mean(),r.max(),np.percentile(r,90)))
    return out

ys=np.arange(-8.1,1.7,0.15)
for name,mi,ci in [("RIGHT leg",0,96),("LEFT leg",0,97)]:
    prof=profile(meshes[mi],ci,ys)
    print(f"\n=== {name} ===")
    print("   y    n   rmean  rmax  r90")
    for y0,n,rm,rx,r9 in prof:
        print(f"  {y0:6.2f} {n:4d} {rm:6.2f} {rx:6.2f} {r9:6.2f} {'#'*int(rx*15)}")

# arms: profile along their own axis approx y (arms mostly vertical here)
for name,mi,ci in [("R forearm",1,5),("L forearm",1,2)]:
    prof=profile(meshes[mi],ci,np.arange(-0.6,4.0,0.2))
    print(f"\n=== {name} ===")
    for y0,n,rm,rx,r9 in prof:
        if n: print(f"  {y0:6.2f} n={n:3d} rmean={rm:5.2f} rmax={rx:5.2f}")
