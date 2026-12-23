"""Fausse camera pour Chrome : video .mjpeg qui enchaine plusieurs volees. usage: video.py DOSSIER SORTIE k1 k2 ..."""
import sys,json,cv2,numpy as np
d,o=sys.argv[1:3]; meta=json.load(open(d+'/meta.json')); k=int(sys.argv[3]); m=meta[k]; W,H=1920,1080
f=[cv2.imread(f'{d}/{k:04d}_{j}.jpg') for j in range(4)]; h,w=f[0].shape[:2]; s=min(1,W/w,H/h); w2,h2=int(w*s),int(h*s); x,y=(W-w2)//2,(H-h2)//2
import os
D=float(os.environ.get('DRIFT','0')); rg=np.random.default_rng(3); cur=[None]
def drift():
    a=rg.uniform(-1,1,8)*D; c=np.cos(.002*a[0]); s_=np.sin(.002*a[0]); z=1+.004*a[1]; M=np.float32([[c*z,-s_*z,0],[s_*z,c*z,0]]); M[:,2]=np.array([W/2,H/2])-M[:,:2]@[W/2,H/2]+a[2:4]*6; cur[0]=(M,1+.13*a[4:7])
def fr(i,hand=False,dx=0):
    b=np.full((H,W,3),(90,95,100),np.uint8); b[y:y+h2,x:x+w2]=cv2.resize(f[i],(w2,h2),interpolation=cv2.INTER_AREA)
    if os.environ.get('TROUS') and i==0 and cur_t[0]:
        q=np.random.default_rng(4); c=[W//2,H//2]
        for _ in range(12): cv2.circle(b,(int(c[0]+q.normal(0,110)),int(c[1]+q.normal(0,110))),6,(30,30,30) if q.random()<.6 else (150,160,165),-1,cv2.LINE_AA)
    if hand: cv2.ellipse(b,(W//2+dx,H//2+200),(260,520),20,0,360,(120,150,200),-1)
    if cur[0] is not None: b=np.clip(cv2.warpAffine(b,cur[0][0],(W,H),borderMode=cv2.BORDER_REPLICATE)*cur[0][1],0,255).astype(np.uint8)
    return cv2.imencode('.jpg',b,[1,93])[1].tobytes()
cur_t=[0]
F=30; seq=[fr(0)]*(F*9)
if D:
    for _ in range(4): drift(); seq+=[fr(0)]*(F*3)
for j in [int(x) for x in os.environ.get('SEQ','1,2,3').split(',') if x]:
    if D: drift()
    seq+=[fr(j)]*(F*4)
L=int((os.environ.get('SEQ','1,2,3').split(',') or ['0'])[-1] or 0)
seq+=[fr(L)]*(F*3)+[fr(L,True,dx) for dx in range(-200,200,8)];cur_t[0]=1;seq+=[fr(0,True,dx) for dx in range(200,900,20)]+[fr(0)]*(F*6)
open(o,'wb').write(b''.join(seq))
json.dump(dict(taps=[[t[0]*s+x,t[1]*s+y] for t in m['taps']],darts=m['darts'],loop=len(seq)/F),open(o+'.json','w'))
