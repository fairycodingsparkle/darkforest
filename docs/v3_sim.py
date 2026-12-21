"""Rough simulator for the version 3 proposal. It is not the game: policies are crude, diplomacy is minimal, and standing orders are missing.
Use it to compare settings, not to predict real agents.   Run: uv run --with numpy==2.5.5 docs/v3_sim.py [galaxies per setting]

Settings: m = matter per star, uplag = extra matter per turn for each light-turn beyond the first from the capital, disc = shared research discount,
keep = share of legacy kept when a world is destroyed, strike = energy for one 3/4 c weapon, hit = its chance to destroy, N = 0 draws 16 to 32 civilizations."""
import collections, math, os, sys, time
import numpy as np
from concurrent.futures import ProcessPoolExecutor
BASE = dict(T=100, S=288, N=0, c=10., start=30, e=2., maxL=8, grow=4, settle=20, step=2, ship=5., vw=7.5, home_m=300, m=(300, 300), up0=1., uplag=2.,
            noise=4., know=4., strike=80, hit=.8, dt=.06, flash=40., disc=.25, tech=40, exp=.5, keep=1., ruin=0)
POL=['hermit','builder','sprawler','raider','trader','refuge']
MAXW=dict(hermit=4,builder=8,sprawler=99,raider=8,trader=8,refuge=9); CAP=dict(hermit=4)
def game(seed,P,mix=None):
    r=np.random.default_rng(seed); p={**BASE,**P}; T=p['T']; S=p['S']; N=p['N'] or int(r.integers(16,33)); side=math.sqrt(S)*10; pts=np.empty((0,2))
    while len(pts)<S:
        q=r.uniform(0,side,2)
        if not len(pts) or ((pts-q)**2).sum(1).min()>25: pts=np.vstack([pts,q])
    D=np.hypot(*(pts[:,None]-pts[None]).transpose(2,0,1)); lag=np.maximum(1,np.ceil(D/p['c'])).astype(int); ar=np.arange(S); home=[]
    for i in r.permutation(S):
        if all(D[i,j]>=22 for j in home): home.append(i)
        if len(home)==N: break
    N=len(home); own=np.full(S,-1); L=np.zeros(S); M=r.uniform(*p['m'],S); ruined=np.full(S,-1); Lw=np.zeros(S); capit=np.array(home)
    for k,h in enumerate(home): own[h]=k; L[h]=4; M[h]=p['home_m']
    base=mix or POL; off=r.permutation(N); pol=[base[off[i]%len(base)] for i in range(N)]
    E=np.full(N,float(p['start'])); tech=np.zeros((N,3)); prog=np.zeros((N,3)); alive=np.ones(N,bool); died=np.full(N,T+1); heat=np.zeros((T+2,S)); peak=np.zeros(N)
    W=np.zeros((N,S)); Z=np.zeros((N,S)); known=[{} for _ in range(N)]; fl=[]; friend=[set() for _ in range(N)]; ev=collections.Counter(); first={}; loud=np.zeros(N); shot={}; lead=[]; bank=np.zeros(N); active=np.zeros(S); paid=np.zeros(N,int)
    for t in range(1,T+1):
        spend=np.zeros(S)
        for f in fl:
            if f[0]!=t: continue
            _,kind,k,s,x=f
            if kind=='ship' and alive[k]:
                if own[s]<0 and ruined[s]<t: own[s]=k; L[s]=1; active[s]=0
                elif own[s]!=k and own[s]>=0: known[k][s]=t; known[own[s]][x]=t; ev['blunder']+=1
            if kind=='shot' and own[s]>=0 and own[s]!=k:
                v=own[s]; pr=min(.95,max(.05,p['hit']+p['dt']*(x[0]-tech[v,2])))
                if r.random()<pr: ev['worlds']+=1; own[s]=-1; L[s]=0; lost=Lw[s]*(1-p['keep']); bank[v]-=lost; Lw[s]=0; ruined[s]=t+p['ruin']
                else: L[s]=max(1,L[s]//2)
                if r.random()<.5: known[v][x[1]]=t; friend[v].discard(k); friend[k].discard(v)
        fl=[f for f in fl if f[0]>t]
        for k in np.flatnonzero(alive):
            mine=np.flatnonzero(own==k)
            if not len(mine):
                if not any(f[1]=='ship' and f[2]==k for f in fl): alive[k]=False; died[k]=t; ev['death']+=1
                continue
            pk=pol[k]; dark=(pk=='refuge' and t>60)
            best=lambda ws:max(ws,key=lambda w:(L[w],M[w],-w))
            if own[capit[k]]!=k: capit[k]=best(mine)                   # the old capital was destroyed or emptied
            up=p['up0']+p['uplag']*(lag[capit[k],mine]-1); up[mine==capit[k]]=p['up0']
            sup=M[mine]>=up+1                                          # life support, distance and one active development
            act=np.where(sup,np.minimum(L[mine],np.floor(M[mine]-up)),0); M[mine]-=np.where(sup,up+act,0)
            E[k]+=(act*p['e']*(1+.12*tech[k,0])).sum(); active[mine]=act; paid[k]=t if sup.any() else paid[k]
            if not sup[mine==capit[k]].all() and sup.any(): capit[k]=best(mine[sup])   # a failing capital hands over; distances change next turn
            dead=mine[~sup]; L[dead]-=1; gone=dead[L[dead]<=0]; own[gone]=-1; L[gone]=0
            act=act[sup]
            mine=mine[sup]
            if not len(mine): continue
            dn=D[mine].min(0); dev=act.sum(); gain=dev**p['exp']; Lw[mine]+=gain*act/dev; bank[k]+=gain
            def res(j,n):
                lvl=tech[k,j]; 
                if lvl>=5: return
                disc=p['disc'] if any(tech[v,j]>lvl for v in friend[k] if alive[v]) else 0
                need=p['tech']*(lvl+1)*(1-disc); a=min(n,max(0,need-prog[k,j])); prog[k,j]+=a; E[k]-=a; spend[mine[0]]+=a/2
                if r.random()<.04: prog[k,j]=need
                if prog[k,j]>=need: prog[k,j]=0; tech[k,j]+=1
            tg=[s for s in known[k] if own[s]!=k and own[s] not in friend[k] and t-shot.get((k,s),-99)>9 and t+dn[s]/p['vw']<=T]
            late=t>70 and pk not in('hermit',); hot=[s for s in tg if known[k][s]>=t-3]
            if (pk=='raider' and tg) or (late and tg) or (hot and pk!='hermit' and r.random()<.3):
                est=Z[k]/np.maximum(W[k],1e-9); s=max(tg,key=lambda s:est[s]/(1+dn[s]/40)); n=2 if E[k]>=2.5*p['strike'] else 1
                if E[k]>=p['strike']*n:
                    a=mine[D[mine,s].argmin()]
                    for _ in range(n): fl.append((t+max(1,math.ceil(D[a,s]/p['vw'])),'shot',k,s,(tech[k,1],a))); E[k]-=p['strike']; spend[a]+=p['flash']
                    shot[k,s]=t; ev['shots']+=n; first.setdefault('shot',t)
                    if pk=='raider' and E[k]>=p['settle'] and len(mine)<16: fl.append((max(fl[-1][0]+1,t+math.ceil(D[a,s]/p['ship'])),'ship',k,s,a)); E[k]-=p['settle']; spend[a]+=p['settle']/2
            if pk=='trader':
                for s in list(known[k]):
                    v=own[s]
                    if v>=0 and v!=k and v not in friend[k] and E[k]>5:
                        E[k]-=1; spend[mine[0]]+=2
                        if pol[v] in('raider',): known[v][mine[0]]=t
                        elif r.random()<.7: friend[k].add(v); friend[v].add(k); ev['pact']+=1; first.setdefault('pact',t)
            pend=sum(f[1]=='ship' and f[2]==k for f in fl); n=len(mine)+pend; cost=p['settle']+p['step']*(n-1)
            maxw=MAXW[pk]
            if (n<maxw or M[mine].min()<30) and n<maxw+3 and E[k]>=cost and t<T-15:
                gainv=lambda s:M[s]/40-p['uplag']*(lag[capit[k],s]-1)-dn[s]/10
                free=[s for s in np.argsort(dn)[:40] if own[s]!=k and s not in known[k] and ruined[s]<t and M[s]>25 and not any(f[1]=='ship' and f[2]==k and f[3]==s for f in fl)]
                free=[s for s in free if gainv(s)>0]
                if free: s=max(free,key=gainv); a=mine[D[mine,s].argmin()]; fl.append((t+max(1,math.ceil(D[a,s]/p['ship'])),'ship',k,s,a)); E[k]-=cost; spend[a]+=cost/2
            for s in mine[np.argsort(L[mine])][:4]:
                c=p['grow']*(L[s]+1); cap=1 if (dark and s!=mine[L[mine].argmax()]) else CAP.get(pk,p['maxL'])
                if L[s]<cap and M[s]>min(p.get('hor',15),T-t)*L[s] and E[k]>=c+(p['strike'] if pk=='raider' and tg else 0): E[k]-=c; L[s]+=1; spend[s]+=c/2
            if t%2==0: res(({'raider':[1,0,2]}.get(pk,[0,2,0,2,1]))[(t//2)%(3 if pk=='raider' else 5)],E[k]*.35)
        h=np.where(own>=0,p['e']*active+p['up0'],0)+spend; heat[t]=h
        for k in np.flatnonzero(alive):
            mine=np.flatnonzero(own==k); loud[k]+=h[mine].sum()
            if not len(mine): continue
            a=mine[D[mine].argmin(0)]; d=D[a,ar]; tt=t-lag[a,ar]; see=np.where(tt>0,heat[np.maximum(tt,0),ar],0); sd=p['noise']*np.maximum(d,5)/10; w=sd**-2
            W[k]=W[k]*.92+w; Z[k]=Z[k]*.92+w*(see+r.normal(0,1,S)*sd); est=Z[k]/W[k]; ok=(est*np.sqrt(W[k])>p['know'])&(own!=k)&(tt>0)
            for s in np.flatnonzero(ok): known[k][s]=known[k].get(s,t); first.setdefault('found',t)
            for s in [s for s in known[k] if not ok[s] and t-known[k][s]>15]: del known[k][s]
        tot=bank.copy(); tot[~alive]=-1; lead.append(int(tot.argmax()))
    fin=[bool(alive[k] and (own==k).any() and paid[k]==t) for k in range(N)]; sc=np.array([(tot[k] if fin[k] else -1e3+died[k]) for k in range(N)]); win=int(sc.argmax()); od=np.argsort(-sc); wmine=own==win
    return dict(win=pol[win],pol=pol,fin=fin,top=[pol[k] for k in od[:N//4]],ev=ev,first=first,l33=lead[32]==win,l80=lead[79]==win,r=np.corrcoef(loud/np.minimum(died,T),fin)[0,1] if 0<sum(fin)<N else np.nan,worlds=int(wmine.sum()),refuge=L[wmine].sum()<=3)
def _g(a): return game(*a)
def summary(rs,pols):
    n=len(rs); c=collections.Counter(r['win'] for r in rs); top=collections.Counter(x for r in rs for x in r['top']); tt=sum(top.values()); sv={x:np.mean([a for r in rs for q,a in zip(r['pol'],r['fin']) if q==x]) for x in pols}; ev=sum((r['ev'] for r in rs),collections.Counter())
    return dict(win=[100*c[x]/n for x in pols],top=[100*top[x]/tt for x in pols],surv=[100*sv[x] for x in pols],shots=ev['shots']/n,worlds=ev['worlds']/n,pacts=ev['pact']/n,l33=100*np.mean([r['l33'] for r in rs]),l80=100*np.mean([r['l80'] for r in rs]),r=np.nanmean([r['r'] for r in rs]),ref=100*np.mean([r['refuge'] for r in rs]),ww=np.median([r['worlds'] for r in rs]),shot=np.median([r['first'].get('shot',999) for r in rs]))
def show(name,s,pols=POL):
    f=lambda v:' '.join(f'{x:3.0f}' for x in v)
    print(f"{name:34}| win {f(s['win'])} | top¼ {f(s['top'])} | surv {f(s['surv'])} | shots {s['shots']:4.0f} worlds {s['worlds']:4.0f} pacts {s['pacts']:3.0f} | lead@33 wins {s['l33']:3.0f}% @80 {s['l80']:3.0f}% | tiny refuge wins {s['ref']:3.0f}% | winner worlds {s['ww']:2.0f} | 1st shot {s['shot']:3.0f} | loud/surv {s['r']:+.2f}",flush=True)
def sweep(cfgs,n,ex):
    jobs=[(s,P,None) for P in cfgs.values() for s in range(n)]; rs=list(ex.map(_g,jobs,chunksize=4)); return {k:summary(rs[i*n:(i+1)*n],POL) for i,k in enumerate(cfgs)}


if __name__ == '__main__':
    n, t0 = int(sys.argv[1]) if len(sys.argv) > 1 else 60, time.time()
    tests = {'proposed': {}, 'matter 150 (round 3)': dict(m=(150, 150), home_m=150, uplag=0.), 'matter 300, no distance cost': dict(uplag=0.), 'matter 225': dict(m=(225, 225), home_m=225), 'matter 375': dict(m=(375, 375), home_m=375),
             'distance cost 1': dict(uplag=1.), 'distance cost 3': dict(uplag=3.), 'no discount': dict(disc=0.), 'half discount': dict(disc=.5), 'lose half legacy with world': dict(keep=.5), '48 civilizations': dict(N=48, S=576)}
    print('order:', ' '.join(POL))
    with ProcessPoolExecutor(max(1, min(14, (os.cpu_count() or 2) // 2))) as ex:
        jobs = [(5000 + s, P, None) for P in tests.values() for s in range(n)]
        rs = list(ex.map(_g, jobs, chunksize=4))
        for i, k in enumerate(tests):
            show(k, summary(rs[i * n:(i + 1) * n], POL))
    print(f'{time.time() - t0:.0f}s')
