"""Correct-z-test renderer with arbitrary camera, per-component or filtered rendering."""
import struct, json, sys, zlib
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

V=[];T=[];C=[];N=[]; base=0; cc=0
comps_per_mesh=[]
for mi,mesh in enumerate(j['meshes']):
    p=mesh['primitives'][0]
    pos=acc(p['attributes']['POSITION']).astype(np.float64)
    nrm=acc(p['attributes']['NORMAL']).astype(np.float64)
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
    comp=comp+cc   # global component ids
    comps_per_mesh.append(len(m))
    V.append(pos); T.append(idx+base); C.append(comp); N.append(nrm); base+=len(pos); cc+=len(m)
V=np.vstack(V);T=np.vstack(T);C=np.concatenate(C);N=np.vstack(N)

rng=np.random.default_rng(3)
colors=rng.integers(50,255,size=(cc,3)).astype(np.float64)

def write_png(fn,img):
    h,w,_=img.shape
    raw=np.clip(img,0,255).astype(np.uint8)
    for g in range(0,w,100): raw[:,g,:]=np.maximum(raw[:,g,:],70)
    for g in range(0,h,100): raw[g,:,:]=np.maximum(raw[g,:,:],70)
    def chunk(t,d):
        c=struct.pack('>I',len(d))+t+d
        return c+struct.pack('>I',zlib.crc32(t+d)&0xffffffff)
    png=b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',w,h,8,2,0,0,0))
    png+=chunk(b'IDAT',zlib.compress(b''.join(b'\x00'+raw[i].tobytes() for i in range(h)),6))
    png+=chunk(b'IEND',b'')
    open(fn,'wb').write(png); print("wrote",fn)

def render(fname, cam_pos, target=None, up=(0,1,0), size=900, filter_fn=None, use_colors=True, light=None):
    cam=np.array(cam_pos,dtype=np.float64)
    target=np.array(target if target is not None else V.mean(0),dtype=np.float64)
    d=target-cam; d/=np.linalg.norm(d)          # camera looks toward target
    up=np.array(up,dtype=np.float64)
    r=np.cross(d,up); r/=np.linalg.norm(r)      # camera right
    u=np.cross(r,d)                              # camera up
    # depth = distance along d (larger = farther)
    depth=(V-cam)@d
    px=(V-cam)@r; py=(V-cam)@u
    mn=np.array([px.min(),py.min()]); mx=np.array([px.max(),py.max()])
    ctr=(mn+mx)/2; span=(mx-mn).max()*1.08
    if filter_fn is not None:
        keep=filter_fn(V,C,T)
        sel=keep[T].all(1)
        if sel.any():
            pts=V[T[sel]].reshape(-1,3)
            pp=(pts-cam)@r; pq=(pts-cam)@u
            mn=np.array([pp.min(),pq.min()]); mx=np.array([pp.max(),pq.max()])
            ctr=(mn+mx)/2; span=(mx-mn).max()*1.08
    scale=(size-1)/span
    sx=((px-ctr[0])*scale+size/2).astype(np.int32)
    sy=((size/2)-(py-ctr[1])*scale).astype(np.int32)
    zbuf=np.full((size,size),1e18)
    img=np.full((size,size,3),16.0)
    tris=T if filter_fn is None else T[filter_fn(V,C,T)[T].all(1)]
    # shade with vertex normals (geometric normal)
    light=np.array(light if light is not None else (-cam+target),dtype=np.float64)
    light/=np.linalg.norm(light)
    for ti in range(len(tris)):
        a,b,c=tris[ti]
        x0,x1,x2=sx[a],sx[b],sx[c]; y0,y1,y2=sy[a],sy[b],sy[c]
        minx=max(int(min(x0,x1,x2)),0); maxx=min(int(max(x0,x1,x2)),size-1)
        miny=max(int(min(y0,y1,y2)),0); maxy=min(int(max(y0,y1,y2)),size-1)
        if minx>maxx or miny>maxy: continue
        area=(x1-x0)*(y2-y0)-(x2-x0)*(y1-y0)
        if abs(area)<1e-9: continue
        xs=np.arange(minx,maxx+1); ys=np.arange(miny,maxy+1)
        gx,gy=np.meshgrid(xs,ys)
        w0=((x1-gx)*(y2-gy)-(x2-gx)*(y1-gy))/area
        w1=((x2-gx)*(y0-gy)-(x0-gx)*(y2-gy))/area
        w2=1-w0-w1
        m=(w0>=-0.001)&(w1>=-0.001)&(w2>=-0.001)
        if not m.any(): continue
        z=w0*depth[a]+w1*depth[b]+w2*depth[c]
        sub=zbuf[miny:maxy+1,minx:maxx+1]
        upd=m&(z<sub)
        if not upd.any(): continue
        sub[upd]=z[upd]
        nv=N[a]+N[b]+N[c]; nv/= (np.linalg.norm(nv) or 1)
        sh=0.35+0.65*max(0.0,abs(float(nv@light)))
        col=(colors[C[a]] if use_colors else np.array([200.,60.,40.]))*sh
        region=img[miny:maxy+1,minx:maxx+1]
        region[upd]=col
    write_png(fname,img)

LR=np.array([-0.7945,0,-0.6073]); LR/=np.linalg.norm(LR)
FR=np.array([0.6073,0,-0.7945]); FR/=np.linalg.norm(FR)
LR3=LR; FR3=FR
body_ctr=np.array([2.387,0,2.224])

what=sys.argv[1] if len(sys.argv)>1 else 'all'
out=sys.argv[2] if len(sys.argv)>2 else '/home/user/AR-armor/_things'

def only(*comps):
    s=set(comps)
    return lambda V,C,T: np.isin(C,list(s))

if what=='all':
    # fixed views of whole body: camera on front side (along +FR from body)
    render(f'{out}/v_front.png', body_ctr+FR*26+np.array([0,1.5,0]), target=body_ctr+np.array([0,1.5,0]))
    render(f'{out}/v_back.png',  body_ctr-FR*26+np.array([0,1.5,0]), target=body_ctr+np.array([0,1.5,0]))
    render(f'{out}/v_left.png',  body_ctr+LR*26+np.array([0,1.5,0]), target=body_ctr+np.array([0,1.5,0]))
    render(f'{out}/v_right.png', body_ctr-LR*26+np.array([0,1.5,0]), target=body_ctr+np.array([0,1.5,0]))
    render(f'{out}/v_34.png',    body_ctr+(FR+LR)*18+np.array([0,2,0]), target=body_ctr+np.array([0,1.5,0]))
elif what=='helmet':
    # helmet comps: 95 main, 45 rear, 93/94 ears, 115/116 eyes
    f=only(95,45,93,94,116,117)
    hc=np.array([1.23,7.0,2.69])
    render(f'{out}/h_front.png', hc+FR*9, target=hc, filter_fn=f, size=700)
    render(f'{out}/h_back.png',  hc-FR*9, target=hc, filter_fn=f, size=700)
    render(f'{out}/h_left.png',  hc+LR*9, target=hc, filter_fn=f, size=700)
    render(f'{out}/h_right.png', hc-LR*9, target=hc, filter_fn=f, size=700)
    render(f'{out}/h_34.png',    hc+(FR+LR)*6+np.array([0,1,0]), target=hc, filter_fn=f, size=700)
elif what=='legs':
    f=only(96,97)
    render(f'{out}/legs_front.png', np.array([3.6,-3.5,2.2])+FR*18, target=np.array([3.6,-3.5,2.2]), filter_fn=f, size=700)
    render(f'{out}/legs_side.png',  np.array([3.6,-3.5,2.2])+LR*18, target=np.array([3.6,-3.5,2.2]), filter_fn=f, size=700)

if what=='iso':
    import os
    # comp45 alone, front view of head
    f=only(45); hc=np.array([1.23,7.0,2.69])
    render(f'{out}/iso45_front.png', hc+FR*9, target=hc, filter_fn=f, size=500)
    f=only(95)
    render(f'{out}/iso95_front.png', hc+FR*9, target=hc, filter_fn=f, size=500)
    f=only(95)
    render(f'{out}/iso95_34.png', hc+(FR+LR)*6+np.array([0,0.5,0]), target=hc, filter_fn=f, size=500)
