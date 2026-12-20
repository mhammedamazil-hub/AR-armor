"""Software-rasterize GLB triangles to PNG views, colored by connected component."""
import struct, json, sys, zlib
import numpy as np

path = sys.argv[1]
outdir = sys.argv[2]

with open(path,'rb') as f: data=f.read()
off=12; chunks={}
while off < len(data):
    clen,ctype = struct.unpack('<I4s', data[off:off+8]); chunks[ctype]=data[off+8:off+8+clen]; off+=8+clen
j=json.loads(chunks[b'JSON']); bin_data=chunks[b'BIN\x00']

def get_accessor(i):
    a=j['accessors'][i]; bv=j['bufferViews'][a['bufferView']]
    base=bv.get('byteOffset',0)+a.get('byteOffset',0)
    nc={'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4}[a['type']]
    dt={5126:'<f4',5123:'<u2',5125:'<u4',5121:'<u1',5120:'<i1',5122:'<i2'}[a['componentType']]
    return np.frombuffer(bin_data,dtype=np.dtype(dt),count=a['count']*nc,offset=base).reshape(a['count'],nc)

class DSU:
    def __init__(s,n): s.p=list(range(n))
    def find(s,x):
        while s.p[x]!=x: s.p[x]=s.p[s.p[x]]; x=s.p[x]
        return x
    def union(s,a,b):
        ra,rb=s.find(a),s.find(b)
        if ra!=rb: s.p[rb]=ra

verts_all=[]; tris_all=[]; comp_ids=[]
vbase=0
comp_counter=0
mesh_bounds=[]
for mi,mesh in enumerate(j['meshes']):
    prim=mesh['primitives'][0]
    pos=get_accessor(prim['attributes']['POSITION']).astype(np.float64)
    idx=get_accessor(prim['indices']).reshape(-1,3).astype(np.int64)
    key=np.round(pos,5); uniq,inv=np.unique(key,axis=0,return_inverse=True)
    dsu=DSU(len(uniq))
    for t in idx:
        dsu.union(inv[t[0]],inv[t[1]]); dsu.union(inv[t[1]],inv[t[2]])
    roots=np.array([dsu.find(x) for x in range(len(uniq))])
    comp_of_root={}
    comp_of_vert=np.zeros(len(pos),dtype=np.int64)
    for w in range(len(pos)):
        r=roots[inv[w]]
        if r not in comp_of_root:
            comp_of_root[r]=comp_counter; comp_counter+=1
        comp_of_vert[w]=comp_of_root[r]
    verts_all.append(pos); tris_all.append(idx+vbase); comp_ids.append(comp_of_vert)
    vbase+=len(pos)
V=np.vstack(verts_all); T=np.vstack(tris_all); C=np.hstack(comp_ids)
print("verts",len(V),"tris",len(T),"comps",comp_counter)

rng=np.random.default_rng(7)
colors=rng.integers(40,255,size=(comp_counter,3)).astype(np.float64)
# make big comps distinctive
sizes=np.bincount(C[T[:,0]],minlength=comp_counter)
order=np.argsort(-sizes)
palette=np.array([[230,40,40],[40,120,230],[240,200,40],[40,200,120],[200,40,200],[240,140,40],[80,220,220],[255,255,255],[150,150,150],[120,60,30]],dtype=np.float64)
for rank,ci in enumerate(order[:len(palette)]):
    colors[ci]=palette[rank]

def render(view, size=900, fname='view.png'):
    # view: direction camera looks along (e.g. (0,0,-1) means camera at +Z looking -Z)
    d=np.array(view,dtype=np.float64); d/=np.linalg.norm(d)
    up=np.array([0,1,0],dtype=np.float64)
    if abs(np.dot(d,up))>0.95: up=np.array([1,0,0],dtype=np.float64)
    r=np.cross(up,d); r/=np.linalg.norm(r)
    u=np.cross(d,r)
    P=np.stack([V@r, V@u, -(V@d)],axis=1)  # x right, y up, z depth (more negative = farther? camera looks along +d so depth = V@d, closer = larger)
    depth=V@d
    mn=P[:,:2].min(0); mx=P[:,:2].max(0)
    ctr=(mn+mx)/2; span=(mx-mn).max()*1.1
    scale=(size-1)/span
    sx=((P[:,0]-ctr[0])*scale+size/2).astype(np.int32)
    sy=((size/2)-(P[:,1]-ctr[1])*scale).astype(np.int32)
    zbuf=np.full((size,size),-1e18)
    img=np.full((size,size,3),18.0)
    # per-triangle raster (flat, z-shaded)
    normals=np.cross(V[T[:,1]]-V[T[:,0]], V[T[:,2]]-V[T[:,0]])
    ln=np.linalg.norm(normals,axis=1); ln[ln==0]=1; normals/=ln[:,None]
    shade=np.clip(0.35+0.65*np.abs(normals@d),0,1)
    for ti in range(len(T)):
        a,b,c=T[ti]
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
        upd=m&(z>sub)
        if not upd.any(): continue
        sub[upd]=z[upd]
        ci=C[a]
        col=colors[ci]*shade[ti]
        region=img[miny:maxy+1,minx:maxx+1]
        region[upd]=col
    write_png(f'{outdir}/{fname}', img)

def write_png(fn, img):
    h,w,_=img.shape
    raw=np.clip(img,0,255).astype(np.uint8)
    # add grid lines every 100px for scale reference
    for g in range(0,w,100): raw[:,g,:]=np.maximum(raw[:,g,:],60)
    for g in range(0,h,100): raw[g,:,:]=np.maximum(raw[g,:,:],60)
    def chunk(t,d):
        c=struct.pack('>I',len(d))+t+d
        return c+struct.pack('>I',zlib.crc32(t+d)&0xffffffff)
    png=b'\x89PNG\r\n\x1a\n'
    png+=chunk(b'IHDR',struct.pack('>IIBBBBB',w,h,8,2,0,0,0))
    png+=chunk(b'IDAT',zlib.compress(b''.join(b'\x00'+raw[i].tobytes() for i in range(h)),6))
    png+=chunk(b'IEND',b'')
    open(fn,'wb').write(png)
    print("wrote",fn)

render((0,0,-1), fname='front.png')   # camera at +Z looking toward -Z? d=(0,0,-1): camera behind -Z... 
render((0,0,1),  fname='back.png')
render((-1,0,0), fname='right.png')
render((1,0,0),  fname='left.png')
render((0,-1,0), fname='top.png')
render((0,1,0),  fname='bottom.png')
