"""Fausse camera pour Chrome : video .mjpeg qui enchaine plusieurs volees. usage: video.py DOSSIER SORTIE k1 k2 ..."""
import sys,json,cv2,numpy as np
d,o=sys.argv[1:3]; meta=json.load(open(d+'/meta.json')); k=int(sys.argv[3]); m=meta[k]; W,H=1920,1080
f=[cv2.imread(f'{d}/{k:04d}_{j}.jpg') for j in range(4)]; h,w=f[0].shape[:2]; s=min(1,W/w,H/h); w2,h2=int(w*s),int(h*s); x,y=(W-w2)//2,(H-h2)//2
def fr(i,hand=False,dx=0):
    b=np.full((H,W,3),(90,95,100),np.uint8); b[y:y+h2,x:x+w2]=cv2.resize(f[i],(w2,h2),interpolation=cv2.INTER_AREA)
    if hand: cv2.ellipse(b,(W//2+dx,H//2+200),(260,520),20,0,360,(120,150,200),-1)
    return cv2.imencode('.jpg',b,[1,93])[1].tobytes()
F=30; seq=[fr(0)]*(F*9)
for j in (1,2,3): seq+=[fr(j)]*(F*4)
seq+=[fr(3)]*(F*3)+[fr(3,True,dx) for dx in range(-200,200,8)]+[fr(0,True,dx) for dx in range(200,900,20)]+[fr(0)]*(F*6)
open(o,'wb').write(b''.join(seq))
json.dump(dict(taps=[[t[0]*s+x,t[1]*s+y] for t in m['taps']],darts=m['darts'],loop=len(seq)/F),open(o+'.json','w'))
