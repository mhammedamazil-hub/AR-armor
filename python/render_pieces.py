"""Render armour.glb (one node per piece) - assembled + exploded verification views."""
import struct, json, sys, zlib
import numpy as np

path='/home/user/AR-armor/website/public/assets/armour.glb'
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

GROUP_COLORS={
 'helmet':(240,240,240),'torso':(220,60,50),'arm':(60,120,230),
 'hand':(240,180,40),'leg':(60,200,120)}
rng=np.random.default_rng(11)  # per-piece palette below

V=[];T=[];C=[];N=[];base=0
names=[]
for ni,node in enumerate(j['nodes']):
    mesh=j['meshes'][node['mesh']]
    names.append(node['name'])
    for pr in mesh['primitives']:
        pos=acc(pr['attributes']['POSITION']).astype(np.float64)
        nrm=acc(pr['attributes']['NORMAL']).astype(np.float64)
        idx=acc(pr['indices']).reshape(-1,3).astype(np.int64)
        V.append(pos); T.append(idx+base); N.append(nrm)
        C.append(np.full(len(pos),ni,dtype=np.int64))
        base+=len(pos)
V=np.vstack(V);T=np.vstack(T);C=np.concatenate(C);N=np.vstack(N)
EXPLODE_CENTER=None

# piece colors by group using armour.json
meta=json.load(open('/home/user/AR-armor/website/public/assets/armour.json'))
group_of={p['id']:p['group'] for p in meta['pieces']}
palette=rng.integers(45,255,size=(len(names),3)).astype(float)
colors=palette.copy()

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

LR=np.array([-0.7945,0,-0.6073]); LR/=np.linalg.norm(LR)
FR=np.array([0.6073,0,-0.7945]); FR/=np.linalg.norm(FR)
body_ctr=np.array([2.387,0,2.224])

def render(fname, cam_pos, target=None, size=900, explode=None, only_names=None):
    cam=np.array(cam_pos,float); target=np.array(target if target is not None else body_ctr,float)
    d=target-cam; d/=np.linalg.norm(d)
    up=np.array([0,1,0],float)
    r=np.cross(d,up); r/=np.linalg.norm(r); u=np.cross(r,d)
    P=V.copy()
    if explode is not None:
        # push each piece away from body center along (piece_center - body_ctr)
        for i,nm in enumerate(names):
            m=C==i
            if not m.any(): continue
            pc=P[m].mean(0)
            dirv=pc-(EXPLODE_CENTER if 'EXPLODE_CENTER' in globals() and globals()['EXPLODE_CENTER'] is not None else np.array([2.4,1.0,2.4]))
            n=np.linalg.norm(dirv) or 1
            P[m]=P[m]+dirv/n*explode
    depth=(P-cam)@d; px=(P-cam)@r; py=(P-cam)@u
    vkeep=np.ones(len(P),bool)
    if only_names is not None:
        ids=[names.index(nm) for nm in only_names if nm in names]
        vkeep=np.isin(C,ids)
    mn=np.array([px[vkeep].min(),py[vkeep].min()]); mx=np.array([px[vkeep].max(),py[vkeep].max()])
    ctr=(mn+mx)/2; span=(mx-mn).max()*1.08
    scale=(size-1)/span
    sx=((px-ctr[0])*scale+size/2).astype(np.int32)
    sy=((size/2)-(py-ctr[1])*scale).astype(np.int32)
    zbuf=np.full((size,size),1e18); img=np.full((size,size,3),16.0)
    light=d.copy()
    keep=np.ones(len(T),bool)
    if only_names is not None:
        ids=[names.index(nm) for nm in only_names if nm in names]
        keep=np.isin(C[T[:,0]],ids)
    tris=T[keep]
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
        nv=N[a]+N[b]+N[c]; nv/=(np.linalg.norm(nv) or 1)
        sh=0.35+0.65*max(0.0,abs(float(nv@light)))
        col=colors[C[a]]*sh
        img[miny:maxy+1,minx:maxx+1][upd]=col
    write_png(fname,img)

out=sys.argv[1] if len(sys.argv)>1 else '/home/user/AR-armor/_things'
render(f'{out}/p_front.png', body_ctr+FR*26+np.array([0,1.5,0]), target=body_ctr+np.array([0,1.5,0]))
render(f'{out}/p_back.png',  body_ctr-FR*26+np.array([0,1.5,0]), target=body_ctr+np.array([0,1.5,0]))
render(f'{out}/p_exploded.png', body_ctr+(FR+LR)*22+np.array([0,3,0]), target=np.array([2.4,1.0,2.4]), explode=2.2, size=1000)
# head close-up exploded
hc=np.array([1.3,6.8,2.7])
render(f'{out}/p_head.png', hc+FR*8+np.array([0,1,0]), target=hc, size=700, explode=1.0,
       only_names=['helmet_shell','faceplate','helmet_rear','neck','eyes'])
# legs close-up exploded
lc=np.array([3.5,-3.5,2.0])
render(f'{out}/p_legs.png', lc+FR*16, target=lc, size=700, explode=1.2,
       only_names=['thigh_left','knee_left','shin_left','boot_left','thigh_right','knee_right','shin_right','boot_right'])
# arm close-up
ac=np.array([3.9,2.5,4.3])
render(f'{out}/p_arm.png', ac+FR*10, target=ac, size=700, explode=0.8,
       only_names=['shoulder_left','upperarm_left','elbow_left','forearm_left','hand_left'])

if __name__ == '__main__' and len(sys.argv)>2 and sys.argv[2]=='head2':
    # explode head pieces from HEAD center, larger, 3/4 view
    hc=np.array([1.3,6.9,2.7])
    def render2(fname, cam_pos, target, size, ex):
        render.__wrapped__ if False else None
        # reuse render with custom explode center: monkey via global
        global EXPLODE_CENTER
        EXPLODE_CENTER=hc
        render(fname, cam_pos, target, size=size, explode=ex,
               only_names=['helmet_shell','faceplate','helmet_rear','neck'])
    EXPLODE_CENTER=hc
    render2(f'{out}/p_head2.png', hc+(FR+LR)*7+np.array([0,1.5,0]), hc, 800, 2.6)
    render2(f'{out}/p_head3.png', hc+FR*8+np.array([0,1.2,0]), hc, 800, 2.6)
