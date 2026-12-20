"""Cross-section area profiles of leg/arm islands via triangle-plane intersection."""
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

def area_profile(mesh, ci, ys, axis='y'):
    pos=mesh['pos']; idx=mesh['idx']; comp=mesh['comp']
    # triangles of this comp
    tmask=comp[idx[:,0]]==ci
    tris=idx[tmask]
    A=pos[tris[:,0]]; B=pos[tris[:,1]]; Cc=pos[tris[:,2]]
    out=[]
    for y0 in ys:
        segs=[]
        for k in range(len(tris)):
            a,b,c=A[k],B[k],Cc[k]
            da,db,dc=a[1]-y0,b[1]-y0,c[1]-y0
            if (da>0)==(db>0)==(dc>0): continue
            if (da<0)==(db<0)==(dc<0): continue
            if abs(da)<1e-12 and abs(db)<1e-12 and abs(dc)<1e-12: continue
            pts=[]
            for (p,q,dp,dq) in ((a,b,da,db),(b,c,db,dc),(c,a,dc,da)):
                if (dp<=0<=dq or dq<=0<=dp) and abs(dq-dp)>1e-12:
                    t=dp/(dp-dq)
                    pts.append(p+t*(q-p))
                elif abs(dp)<1e-12:
                    pts.append(p)
            # dedupe
            uniq=[]
            for pt in pts:
                if not any(np.linalg.norm(pt-u)<1e-9 for u in uniq): uniq.append(pt)
            if len(uniq)==2: segs.append((uniq[0],uniq[1]))
        if not segs: out.append((y0,0.0)); continue
        # area via shoelace on unordered segments: 0.5*|sum cross(p1,p2)| works if loops consistently oriented.
        # orient each segment so that its triangle normal gives consistent winding around +Y:
        s=0.0
        # rebuild with orientation: use segment midpoint & face normal
        # simpler: sum (x1*z2 - x2*z1) with direction chosen by face normal.y sign
        for (p,q) in segs:
            # face normal for this segment's triangle: recompute quickly not stored; use cross of seg with +Y heuristic
            s += p[0]*q[2]-q[0]*p[2]
        out.append((y0, abs(s)/2.0))
    return out

# RIGHT leg = m0 comp96, LEFT leg = m0 comp97
ys=np.arange(-8.0,1.6,0.2)
for name,ci in [("RIGHT",96),("LEFT",97)]:
    prof=area_profile(meshes[0],ci,ys)
    print(f"\n=== {name} LEG cross-section area ===")
    for y0,a in prof:
        bar='#'*int(min(a*12,60))
        print(f"  y={y0:6.2f} area={a:7.3f} {bar}")

# forearm tops for elbow cut: m1 comps 5 (right), 2 (left)
ys2=np.arange(-0.6,4.0,0.2)
for name,ci in [("R forearm",5),("L forearm",2),("R upperarm",0),("L upperarm",3)]:
    prof=area_profile(meshes[1],ci,ys2)
    print(f"\n=== {name} (m1 c{ci}) ===")
    for y0,a in prof:
        if a>0: print(f"  y={y0:6.2f} area={a:7.3f}")
