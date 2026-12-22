"""Fabrique des images de synthese : cible vide puis 1, 2, 3 flechettes. usage: render.py DOSSIER N GRAINE [mode]"""
import sys, json, math, os
import numpy as np, cv2
cv2.setNumThreads(2)
out, N, seed = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]); mode = sys.argv[4] if len(sys.argv) > 4 else 'biais'
Q=float(os.environ.get('Q','1.5')) # 1 = 1080p, 2 = 4K ; la page reduit la 4K autour de 1.5
os.makedirs(out, exist_ok=True)
ORDER=[20,1,18,4,13,6,10,15,2,17,3,19,7,16,8,11,14,9,12,5]
S=4.0; HALF=300; C=int(HALF*S)
def pt(r,a): a=math.radians(a); return (r*math.sin(a), -r*math.cos(a))
def P(p,sh=16): return [int(round((p[0]*S+C)*sh)),int(round((p[1]*S+C)*sh))]
def board(rng):
    wall=rng.integers(60,215,3).tolist() if rng.random()<.6 else [200,205,210]
    im=np.full((2*C,2*C,3),wall,np.uint8)
    if rng.random()<.5: cv2.circle(im,(C,C),int(290*S),tuple(int(v) for v in rng.integers(20,70,3)),-1,cv2.LINE_AA)
    cv2.circle(im,(C,C),int(225*S),(24,24,24),-1,cv2.LINE_AA)
    cream=(168+int(rng.integers(-15,15)),205,218); black=(34,32,32); red=(40,38,175+int(rng.integers(-20,20))); green=(70,125+int(rng.integers(-20,20)),30)
    def wedge(r0,r1,a,col):
        p=[pt(r1,a-9+i*1.5) for i in range(13)]+[pt(r0,a+9-i*1.5) for i in range(13)]
        cv2.fillPoly(im,[np.array([P(q) for q in p],np.int32)],col,cv2.LINE_AA,4)
    for i in range(20):
        a=i*18; e=i%2==0
        wedge(15.9,170,a,black if e else cream); wedge(99,107,a,red if e else green); wedge(162,170,a,red if e else green)
    cv2.circle(im,(C,C),int(15.9*S),green,-1,cv2.LINE_AA); cv2.circle(im,(C,C),int(6.35*S),red,-1,cv2.LINE_AA)
    tex=cv2.GaussianBlur(rng.normal(0,1,(2*C,2*C)).astype(np.float32),(0,0),1.6); tex=(tex/tex.std()*rng.uniform(4,9))
    im=cv2.add(im,cv2.merge([tex]*3),dtype=cv2.CV_8U)
    for _ in range(int(rng.integers(50,500))): # vieux trous
        x,y=rng.normal(0,70,2); cv2.circle(im,tuple(P((x,y),1)),int(rng.integers(2,4)),(50,60,70),-1,cv2.LINE_AA)
    w=(150,150,150) if rng.random()<.6 else (95,95,95); th=max(2,int(rng.uniform(.6,1.3)*S))
    for r in (6.35,15.9,99,107,162,170): cv2.circle(im,(C,C),int(r*S),w,th,cv2.LINE_AA)
    for i in range(20): cv2.line(im,tuple(P(pt(15.9,i*18+9),1)),tuple(P(pt(170,i*18+9),1)),w,th,cv2.LINE_AA)
    for i,n in enumerate(ORDER):
        x,y=pt(195,i*18); t=str(n); sz=cv2.getTextSize(t,0,3.4,9)[0]; c=P((x,y),1); cv2.putText(im,t,(c[0]-sz[0]//2,c[1]+sz[1]//2),0,3.4,(205,205,205),9,cv2.LINE_AA)
    return im
def norm(v): return v/np.linalg.norm(v)
def scene(k):
    rng=np.random.default_rng(seed*10007+k)
    W,H=(1920,1080) if rng.random()<.5 else (1080,1920)
    W=int(W*Q); H=int(H*Q)
    f=1.54*960*Q*rng.uniform(.95,1.08)
    ang=math.radians(rng.uniform(28,50) if mode!='face' else rng.uniform(3,14)); dist=rng.uniform(600,1000); az=rng.choice([0,180,90])+rng.uniform(-25,25)
    if mode!='face' and W<H: dist=max(dist,800)
    d=np.array([math.cos(math.radians(az))*math.sin(ang), math.sin(math.radians(az))*math.sin(ang), -math.cos(ang)]) # vers la camera ; z negatif = devant la cible
    cam=d*dist; look=rng.normal(0,15,3)*[1,1,0]; z=norm(look-cam); up=np.array([math.sin(rng.normal(0,.05)),-1,0]); x=norm(np.cross(z,up))
    y=np.cross(z,x); Rm=np.stack([x,y,z])
    if Rm[0,0]<0 and abs(Rm[0,0])>.1: Rm[0]*=-1; Rm[1]*=-1
    K=np.array([[f,0,W/2],[0,f,H/2],[0,0,1]]); k1=rng.uniform(-.02,.02); s=max(W,H)/2
    def pj(X):
        q=K@(Rm@(np.asarray(X,float)-cam)); u=q[:2]/q[2]; e=(u-[W/2,H/2])/s; return np.array([W/2,H/2])+e*(1+k1*(e@e))*s
    # fond : homographie puis distorsion (champ inverse)
    A=np.array([[1/S,0,-HALF],[0,1/S,-HALF],[0,0,0],[0,0,1]]); Pm=K@np.hstack([Rm,(-Rm@cam)[:,None]]); Hb=Pm@A; Hi=np.linalg.inv(Hb)
    gx,gy=np.meshgrid(np.arange(W,dtype=np.float32),np.arange(H,dtype=np.float32)); qx=(gx-W/2)/s; qy=(gy-H/2)/s; xx,yy=qx,qy
    for _ in range(4): r=1+k1*(xx*xx+yy*yy); xx,yy=qx/r,qy/r
    U=xx*s+W/2; V=yy*s+H/2; w=Hi[2,0]*U+Hi[2,1]*V+Hi[2,2]; mx=((Hi[0,0]*U+Hi[0,1]*V+Hi[0,2])/w).astype(np.float32); my=((Hi[1,0]*U+Hi[1,1]*V+Hi[1,2])/w).astype(np.float32)
    tex=board(rng); lights=[(norm(np.array([rng.normal(0,.6),-rng.uniform(.3,1.4),-1.])),rng.uniform(.18,.5)) for _ in range(int(rng.integers(1,4)))]
    soft=rng.uniform(1.5,7)*S/2
    # flechettes
    darts=[]; group=rng.random()<.5; aim=pt(103,rng.choice([0,0,198,216])) if group else None
    g0=None
    for _ in range(3):
        p=np.array(aim)+rng.normal(0,17,2) if group else np.array(pt(math.sqrt(rng.random())*172,rng.uniform(0,360)))
        if np.linalg.norm(p)>195: p*=.9
        t=norm(np.array([rng.normal(0,.12),rng.normal(.0,.14),-1.])); rr=rng.uniform(0,90)
        if g0 is None or rng.random()<.1: # meme jeu de flechettes en general
            m0=int(rng.integers(70,190)); g0=dict(bar=(m0,)*3,fl=rng.integers(15,240,3).tolist(),sh=[int(v) for v in rng.integers(15,200,3)],tipc=int(rng.integers(60,170)),tl=rng.uniform(26,36),bl=rng.uniform(42,54),sl=rng.uniform(28,48))
        darts.append(dict(p=p,t=t,roll=rr,**g0))
    def solids(D):
        b=np.array([D['p'][0],D['p'][1],0.]); t=D['t']; a=norm(np.cross(t,[0,1,0])); c=np.cross(t,a); L=0; out=[]
        for n,r0,r1,col in ((D['tl'],.5,1.15,(D['tipc'],)*3),(D['bl'],3.3,3.3,D['bar']),(D['sl'],2.2,2.6,tuple(D['sh']))):
            out.append(('cyl',b+t*L,b+t*(L+n),r0,r1,col)); L+=n
        for q in range(4):
            an=math.radians(D['roll']+90*q); e=a*math.cos(an)+c*math.sin(an); L0=L-12
            out.append(('poly',[b+t*L0,b+t*(L0+12)+e*19,b+t*(L0+38)+e*19,b+t*(L0+42)],tuple(int(v*(.75+.25*(q%2))) for v in D['fl'])))
        return out
    def draw(im,D):
        for o in sorted(solids(D),key=lambda o:0 if o[0]=='cyl' else 1):
            if o[0]=='poly': cv2.fillPoly(im,[np.array([np.round(pj(q)*16) for q in o[1]],np.int32)],o[2],cv2.LINE_AA,4); continue
            _,a,b,r0,r1,col=o; pa,pb=pj(a),pj(b); v=pb-pa; n=np.array([-v[1],v[0]])/max(1e-6,np.linalg.norm(v)); za=f/((Rm@(a-cam))[2]); zb=f/((Rm@(b-cam))[2])
            for i in range(6):
                l=-1+i/3; h=l+1/3+.05; sh=.55+.75*math.exp(-((l+.35)/.4)**2); c=tuple(int(min(255,q*sh)) for q in col)
                cv2.fillPoly(im,[np.array(np.round(np.array([pa+n*l*r0*za,pa+n*h*r0*za,pb+n*h*r1*zb,pb+n*l*r1*zb])*16),np.int32)],c,cv2.LINE_AA,4)
    def shade(ds):
        m=np.ones((2*C,2*C),np.float32)
        for l,st in lights:
            s8=np.zeros((2*C,2*C),np.uint8); g=lambda X:P((X-l*(X[2]/l[2]))[:2])
            for D in ds:
                for o in solids(D):
                    if o[0]=='poly': cv2.fillPoly(s8,[np.array([g(q) for q in o[1]],np.int32)],255,cv2.LINE_AA,4)
                    else:
                        a,b=np.array(g(o[1]),float),np.array(g(o[2]),float); v=b-a; n=np.array([-v[1],v[0]])/max(1e-6,np.linalg.norm(v))*S*16
                        cv2.fillPoly(s8,[np.array(np.round([a+n*o[3],a-n*o[3],b-n*o[4],b+n*o[4]]),np.int32)],255,cv2.LINE_AA,4)
            q=cv2.resize(cv2.GaussianBlur(cv2.resize(s8,None,fx=.25,fy=.25,interpolation=cv2.INTER_AREA),(0,0),soft/4+.3),(2*C,2*C)); m-=q.astype(np.float32)/255*st*.8
        return np.clip(m,.15,1)
    ga,gb=rng.uniform(-.25,.25,2); vig=(1+ga*(gx/W-.5)+gb*(gy/H-.5)).astype(np.float32)*rng.uniform(.7,1.05); blur=rng.uniform(.5,1.1); sig=rng.uniform(1.5,4)
    # cadrage : la cible + de la marge
    ring=np.array([pj((*pt(185,a),0)) for a in range(0,360,10)]); x0,y0=np.maximum(0,ring.min(0)-90*Q).astype(int); x1,y1=np.minimum([W,H],ring.max(0)+90*Q).astype(int); x1-=(x1-x0)%2
    files=[]
    for j in range(4):
        jit=rng.normal(0,.35,2) if j else (0,0); m=shade(darts[:j]); t=cv2.multiply(tex,cv2.merge([m]*3),dtype=cv2.CV_8U) if j else tex
        im=cv2.remap(t,mx+np.float32(jit[0]*S*.4),my+np.float32(jit[1]*S*.4),cv2.INTER_AREA if False else cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE)
        for D in sorted(darts[:j],key=lambda D:-(Rm@(np.array([*D['p'],-60.])-cam))[2]): draw(im,D)
        im=cv2.GaussianBlur(im[y0:y1,x0:x1],(0,0),blur); g=vig[y0:y1,x0:x1]*(rng.uniform(.92,1.08) if j else 1)
        no=cv2.resize(rng.normal(0,sig,im.shape).astype(np.float32),None,fx=1,fy=1); im=np.clip(im*g[...,None]+no*.35,0,255).astype(np.uint8)
        im=cv2.imdecode(cv2.imencode('.jpg',im,[1,88])[1],1); nme=f'{k:04d}_{j}.jpg'; cv2.imwrite(f'{out}/{nme}',im,[1,95]); cv2.cvtColor(im,cv2.COLOR_BGR2RGBA).tofile(f'{out}/{k:04d}_{j}.raw'); files.append(f'{k:04d}_{j}.raw')
    marks=[pj((*pt(170,a),0))-[x0,y0]+rng.normal(0,3*Q,2) for a in (-9,81,171,261)]
    return dict(w=int(x1-x0),h=int(y1-y0),cam=dict(cx=float(W/2-x0),cy=float(H/2-y0),s=float(s)),files=files,taps=[list(map(float,m)) for m in marks],angle=math.degrees(ang),dist=dist,portrait=bool(H>W),group=bool(group),
      darts=[dict(ratio=D['tl']/(D['bl']+D['sl']+30),x=float(D['p'][0]),y=float(D['p'][1]),tip=list(map(float,pj((*D['p'],0))-[x0,y0]))) for D in darts])
json.dump([scene(k) for k in range(N)],open(f'{out}/meta.json','w'))
