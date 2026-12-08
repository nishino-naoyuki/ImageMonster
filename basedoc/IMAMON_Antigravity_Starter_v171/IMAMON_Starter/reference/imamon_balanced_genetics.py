import numpy as np,pandas as pd
import sys
mode=sys.argv[1]; badrate=int(sys.argv[2]); mix=int(sys.argv[3]); fm=float(sys.argv[4]); neg=float(sys.argv[5]); tag=sys.argv[6]; synergy=int(sys.argv[7]); repstart=int(sys.argv[8]); newmix=int(sys.argv[9]); variant=sys.argv[10] if len(sys.argv)>10 else "base"
BASE_GAIN=3.8
useB=mode in ("B","C")
useA=mode in ("A","C")
from pathlib import Path
from numba import njit
@njit(cache=True)
def crossmat(cur,cand,A,depth):
 out=np.zeros(cand.shape,np.int8)
 for i in range(len(cur)):
  for j in range(cand.shape[1]):
   for x in range(30):
    q=A[cur[i],x]
    if q<0:continue
    for y in range(30):
     if q==A[cur[cand[i,j]],y]:out[i,j]=max(out[i,j],9-depth[x]-depth[y])
 return out
def run(name,fac,st,pol,foc,mgr,bf,skill=0,participation=1,smart=False, managed=False, facility_step=.05, player_style=0):
 rng=np.random.default_rng(seed+1); a=P*.2; fatigue=np.zeros(TN); sick=np.zeros(TN,int); injuries=np.zeros(TN,int); lost=np.zeros(TN,int); train=np.zeros(TN,int); rest=np.zeros(TN,int); events=np.zeros(TN,int); skills=np.zeros(TN,int); peak=a.sum(1).copy(); maxrate=np.zeros(TN); caps=np.zeros(TN,bool); records=[]; ix=np.arange(TN); inactive=np.zeros(TN,int)
 ri=np.digitize(st,[21,41,61,76,91]); speed=np.array([.95,.98,1,1.01,1.03,1.05])[ri]; cap=P*np.array([.8,.85,.9,.95,1,1])[ri]; rec=60*recovery*(1+.05*(fac[:,2]-1)); med=1-.05*(fac[:,3]-1); nursery=(1+np.array([.03,.02,.01,0,-.01,-.02])[mgr])*np.array([1,1.005,1.01,1.02,1.03])[fac[:,1]-1]; coef=np.array([1,1.15,.8,1,.8,1.15,1,1.1]); thresholds=[11,24,36,44]; excluded=[12,25,37,45,50]
 for d in range(1750):
  age=(d+.5)*12/350; eff=TH*np.maximum(0,np.minimum(np.minimum(age/starts,1),(finish-age)/(finish-ends))); u=rng.random((5,TN)); week=(d//7)%50+1; weekday=d%7; adult=d>=350; mandatory=week in thresholds; available=sick==0; treating=~available; lost+=treating; sick=np.maximum(0,sick-1)
  event=available & adult & (weekday==6) & (fatigue<100) & (mandatory | ((week not in excluded)&(fatigue<30)&(u[0]<participation)))
  prep=adult and mandatory and weekday in [4,5]; remaining=100-fatigue
  intensity=np.where(pol==0,np.where(remaining>80,2,np.where(remaining>60,1,0)),np.where(pol==1,np.where(remaining>90,3,np.where(remaining>50,2,np.where(remaining>40,1,0))),np.where(remaining>50,3,np.where(remaining>30,2,np.where(remaining>25,1,0)))))
  if smart: intensity=np.where(ix<2173,np.where(fatigue<=20,3,np.where(fatigue<=35,2,np.where(fatigue<=40,1,0))),intensity)
  if player_style==1: intensity=np.where(ix>=2173,np.where(fatigue<40,2,np.where(fatigue<55,1,0)),intensity)
  if player_style>=2: intensity=np.where(ix>=2173,np.where(fatigue<=30,3,np.where(fatigue<=40,2,0)),intensity)
  if managed:
   limitfat=np.select([bf==1,bf==1.01,bf==1.03],[70,60,50],default=40)
   intensity=np.where(ix<2173,np.minimum(intensity,np.maximum(0,np.floor((limitfat-fatigue)/5)).astype(int)),intensity)
  if prep: intensity[:]=0
  limit=cap if adult else P; room=limit-a; eligible=room>1e-8; ranks=np.argsort(np.argsort(a,axis=1),axis=1); weights=np.where(foc[:,None]==0,8-ranks,np.where(foc[:,None]==1,ranks+1,1))*eligible; weights=np.where((ix<2173)[:,None],eligible*np.maximum(room/P,0)**2,weights) if smart else weights; cw=weights.cumsum(1); k=(cw<=u[1,:,None]*cw[:,-1:]).sum(1).clip(0,7); k=np.where(ix>=2173,np.argmax(np.maximum(room/P,0),axis=1),k) if player_style>=2 else k; training=available&~event&(intensity>0) # maintenance permitted even at cap or after growth ends
  tech=training & adult & (u[2]<skill); training &= ~tech; skills+=tech; train+=training; resting=~(training|tech|event); rest+=resting&available; fatigue[resting]=np.maximum(0,fatigue[resting]-rec[resting]); gain=BASE_GAIN*np.array([0,.6,1,1.35])[intensity]*eff*(P[ix,k]/600)*(speed[ix,k]*(1+facility_step*(fac[:,0]-1)) if adult else nursery); a[ix,k]+=np.where(training,np.maximum(0,np.minimum(gain,room[ix,k])),0)
  fatigue+=np.where(training|tech,intensity*5,0); matches=np.searchsorted([.5,.75,.9,1],u[2])+1; fatigue+=event*matches*10; events+=event; fatigue=np.minimum(100,fatigue); prob=np.interp(fatigue,np.arange(0,101,10),[0,0,0,0,0,.001,.005,.02,.1,.25,.5]); hurt=(training|tech|event)&(u[3]<prob); severity=np.searchsorted([.75,.95,.99,1],u[4]); lower=np.array([7,14,30,75])[severity]; upper=np.array([7,21,50,100])[severity]; duration=np.ceil((lower+np.floor(rng.random(TN)*(upper-lower+1)))*med).astype(int); sick[hurt]=duration[hurt]; injuries+=hurt
  a[hurt]*=(1-np.array([.005,.015,.04,.08])[severity[hurt]])[:,None]
  inactive=np.where(training|event|tech,0,inactive+1); decay=np.select([inactive<=1,inactive<=3,inactive<=7,inactive<=14,inactive<=21,inactive<=30],[0,.0005,.001,.002,.003,.004],default=.005); a*=1-np.where((ix>=2173)&adult,decay,0)[:,None]
  t0=np.maximum(0,d/350-finish/12); t1=np.maximum(0,(d+1)/350-finish/12); a*=np.exp(-.06*(t1*t1-t0*t0)[:,None]*coef); peak=np.maximum(peak,a.sum(1)); maxrate=np.maximum(maxrate,a.sum(1)/P.sum(1)); caps|=np.all(a>=cap-1e-7,axis=1)&adult
  if (d+1)%350==0:
   for label,mask in [('all',np.ones(TN,bool))]+[(x,Ttyp==i) for i,x in enumerate(['early','normal','late','sustained'])]:
    records.append(dict(group=name,age=(d+1)//350,type=label,n=mask.sum(),reach=100*np.mean(a.sum(1)[mask]/P.sum(1)[mask]),peak=100*np.mean(maxrate[mask]),competitive=100*np.mean(a.sum(1)[mask]*bf[mask]/3600 if False else a.sum(1)[mask]*bf[mask]/4800),injuries=injuries[mask].mean(),lost=lost[mask].mean(),train=train[mask].mean(),events=events[mask].mean(),skills=skills[mask].mean(),all_caps=100*caps[mask].mean()))
 return a.sum(1)*bf/4800*100, injuries, lost, train, events, maxrate, peak*bf/4800*100


def train_cohort(pot,health,gen,rep,typ_cpu,scenario,player_style):
 global TN,P,seed,Ttyp,recovery,starts,ends,finish,TH
 TN=len(pot); P=pot*600; seed=81000+rep*100+gen
 rng=np.random.default_rng(seed); env=np.random.default_rng(9000+rep)
 Ttyp=rng.choice(4,TN,p=[.25,.4,.25,.1]); recovery=np.array([1.3,1.15,1,.65,.4])[health]; starts=np.array([12,24,42,30])[Ttyp]; ends=np.array([24,36,54,54])[Ttyp]; finish=np.array([48,60,72,84])[Ttyp]; TH=36/((starts+finish-ends)/2+ends-starts)
 nc=len(typ_cpu); base=env.choice(5,nc,p=([.1,.2,.35,.25,.1] if scenario=="base" else [.1,.1,.2,.35,.25]))+1
 fac=np.full((TN,4),5); fac[:nc]=env.integers(np.maximum(1,base-1)[:,None],np.minimum(5,base+1)[:,None]+1,size=(nc,4))
 rank=env.choice(6,TN,p=([.2,.4,.25,.1,.03,.02] if scenario in ("B","C") else [.15,.30,.30,.15,.07,.03])); rank[nc:]=0; lo=np.array([91,76,61,41,21,1]); hi=np.array([100,90,75,60,40,20]); overall=env.integers(lo[rank],hi[rank]+1); st=env.integers(np.maximum(1,overall-20)[:,None],np.minimum(100,overall+20)[:,None]+1,size=(TN,8)); mgr=env.choice(6,TN,p=([.2,.4,.25,.1,.03,.02] if scenario in ("B","C") else [.15,.30,.30,.15,.07,.03])); mgr[nc:]=0
 pol=env.choice(3,TN,p=[.3,.5,.2]); pol[nc:]=1; foc=env.integers(0,3,TN); foc[nc:]=2
 score=st[:nc].mean(1)+5*fac[:nc,0]+3*fac[:nc,2]; eligible=np.arange(nc); elite=eligible[np.argsort(score[eligible])[-round(nc*.05):]]; remain=np.setdiff1d(np.arange(nc),elite); remain=remain[np.argsort(score[remain])]; bf=np.ones(TN); bf[:nc]=1.01; bf[remain[:round(nc*.2)]]=1; bf[remain[-round(nc*.25):]]=1.03; bf[elite]=1.05
 part=np.select([bf==1,bf==1.01,bf==1.03],[.6,.5,.35],default=.25); part[nc:]=[.3,.3,.15,.05,.05][player_style]; pol[nc:]=2 if player_style==0 else 1
 if player_style>=3: st[nc:]=np.maximum(st[nc:],76)
 if player_style==4: st[nc:]=100
 global oldbuff,newbuff
 oldbuff=bf.copy(); newbuff=np.select([bf==1,bf==1.01,bf==1.03,bf==1.05],[1.,1.02,1.03,1.04],default=1.)
 act,inj,lost,days,events,maxrate,peak=run('all',fac,st,pol,foc,mgr,bf,.04,part,scenario=='C',True,.05 if scenario=='base' else .03,player_style)
 return act*newbuff/oldbuff, bf, inj,lost,days,events,maxrate,peak*newbuff/oldbuff

NC=2173; NP=240; N=NC+NP;K=32;G=20;REPS=1; extra=96; stride=N+extra; comparisons=[]; tierrows=[]
strategies=[.4]; rows=[]
depth=np.repeat(np.arange(1,6),[2,4,8,16,32]); w=np.repeat(np.array([70,16,8,3,2])/np.array([2,4,8,16,32]),[2,4,8,16,32]); widths=np.array([.4,.3,.2,.1,.05]); mult=np.array([1.,1.05,1.075,1.125,1.175,1.25,1.375,1.5]); health=np.array([[20,35,40,4,1],[10,24,45,16,5],[9,24,45,17,5],[7,23,45,20,5],[5,20,45,25,5],[2,15,43,32,8],[0,10,30,45,15],[0,5,15,65,15]])/100
pairrng=np.random.default_rng(719); pairs=np.array([(i,j) for i in range(25) for j in range(i+1,25) if (i-j)%25 not in [1,2,3,22,23,24]]); pairrng.shuffle(pairs); badtable=np.zeros((25,25),bool)
for i,j in pairs[:round(badrate/100*625/2)]:badtable[i,j]=badtable[j,i]=True
table=pd.read_csv(Path(__file__).parent/'imamon_nicks_balanced.csv',index_col=0)
assert (table.values==table.values.T).all()
assert ((table.values=='正').sum(1)==6).all() and ((table.values=='逆').sum(1)==10).all()
assert np.array_equal(table.values=='正',np.isin((np.arange(25)[:,None]-np.arange(25))%25,[1,2,3,22,23,24]))
badtable=table.values=='逆'
line_rows=[]; player_rows=[]
for rep in range(repstart,repstart+REPS):
 for strategy in strategies:
  r=np.random.default_rng(20261205+rep); size=stride*(G+1); R=np.zeros((size,8)); F=np.zeros((size,8),bool); S=np.zeros(size,int); A=np.full((size,62),-1,int); L=np.zeros(size,int); species=L.copy(); H=L.copy(); O=np.zeros_like(R); cur=np.arange(N); typ=np.r_[r.permutation(np.repeat(np.arange(4),([174,478,1086,435] if newmix else [217,652,869,435]))),np.repeat([0,0,1,2,3],48)]; R[cur]=np.clip(r.normal(1,.05,(N,8)),.7,1.3); F[cur]=r.random((N,8))<.05; S[cur]=r.choice(5,N,p=[.1,.23,.35,.22,.1]); L[cur]=r.integers(0,25,N); species[cur]=L[cur]; H[cur]=r.choice(5,N,p=[.1,.25,.45,.15,.05]); O[cur]=R[cur]+r.normal(0,.06,(N,8)); nk0=np.zeros(N); cr0=np.zeros(N); bad0=np.zeros(N,bool)
  for g in range(G+1):
   p=R[cur].mean(1)*100
   for t in [-1,0,1,2,3]:
    m=(np.arange(N)<NC)&(True if t==-1 else typ==t); x=p[m]; rows.append([rep,strategy,g*5,t,x.mean(),x.std(),(x<95).mean()*100,(x>=110).mean()*100,(H[cur[m]]>=3).mean()*100,(H[cur[m]]<=1).mean()*100,F[cur[m]].sum(1).mean(),bad0[m].mean()*100,(nk0[m]>0).mean()*100,(nk0[m]==2).mean()*100,(cr0[m]>0).mean()*100,(x>=125).mean()*100,(R[cur[m]]>=1.299999).mean()*100,np.quantile(x,.99),x.max()])
   for lin in range(25):
    m=(np.arange(N)<NC)&(L[cur]==lin); x=p[m]; line_rows.append([rep,g*5,lin,m.sum(),x.mean() if len(x) else np.nan])
   for j in range(5):
    x=p[NC+j*48:NC+(j+1)*48]; player_rows.append([rep,g*5,j,x.mean(),(x<95).mean()*100,(x>=110).mean()*100])
   if g in [20]:
    np.savez(Path(__file__).parent/f"balanced_cohort_{rep}.npz",pot=R[cur],health=H[cur],typ=typ[:NC])
    for style in range(0):
     scenario='C'; act,bf,inj,lost,days,events,mr,peak=train_cohort(R[cur],H[cur],g,rep,typ[:NC],scenario,style); cpu=peak[:NC]; p99=np.quantile(cpu,.99)
     for j in range(5):
      sl=slice(NC+j*48,NC+(j+1)*48); x=peak[sl]; rr=mr[sl]; comparisons.append([rep,style,j,p[sl].mean(),act[sl].mean(),x.mean(),100*np.searchsorted(np.sort(cpu),x).mean()/NC,100*(x>p99).mean(),cpu.mean(),p99,100*rr.mean(),100*rr.max(),100*(rr>=.95).mean(),100*(rr>=1-1e-9).mean(),inj[sl].mean(),events[sl].mean(),lost[sl].mean(),days[sl].mean()])
     for tier in [0,1,2,3,4]:
      m=np.arange(N)<NC
      if tier<4:m &= bf==[1,1.01,1.03,1.05][tier]
      tierrows.append([rep,style,tier,m.sum(),p[m].mean(),act[m].mean(),peak[m].mean(),100*mr[m].mean(),inj[m].mean()])
    pd.DataFrame(comparisons,columns=['rep','style','player','potential','final','peak','above_cpu_pct','top1_pct','cpu_peak','cpu_p99','peak_reach','max_reach','reach95_pct','reach100_pct','injuries','events','lost','train']).to_csv(Path(__file__).parent/f'ab_{tag}_comparison.csv',index=False)
    pd.DataFrame(tierrows,columns=['rep','style','tier','n','potential','final','peak','peak_reach','injuries']).to_csv(Path(__file__).parent/f'ab_{tag}_tiers.csv',index=False)
    print('generation',rep,g,flush=True)
   if g==G:break
   cand=r.integers(0,NC//2,(N,K))*2+(1-np.arange(N)%2)[:,None]; cr=crossmat(cur,cand,A,depth); d=(L[cur,None]-L[cur[cand]])%25; nk=np.isin(d,[1,2,3,22,23,24]).astype(int); ga=A[cur,0];gb=A[cur[cand],0]; la=L[np.maximum(ga,0)][:,None];lb=L[np.maximum(gb,0)]; dg=(la-lb)%25; same=((la==L[cur,None])&(lb==L[cur[cand]]))|((la==L[cur[cand]])&(lb==L[cur,None])); nk+=((nk==1)&(ga[:,None]>=0)&(gb>=0)&np.isin(dg,[1,2,3,22,23,24])&~same)
   bad=badtable[L[cur,None],L[cur[cand]]] & (nk==0) if useA else np.zeros_like(nk,dtype=bool); ab=O[cur[cand]].mean(2); fac=(F[cur[cand]]*(O[cur[cand]]>1)).sum(2);h=H[cur[cand]];tie=r.random((N,K))*1e-6; scores={'random':r.random((N,K)),'ability':ab,'factor':fac+.01*ab,'nicks':nk+.01*ab,'inbreed':(cr>0)+.01*ab,'outbreed':(cr==0)*1.,'health':-h+.01*(cr==0),'combined':ab+.025*nk+.012*fac-.025*h-.035*cr-.075*bad}; 
   if synergy:
    ped=A[cur]; pf=F[cur]|(F[np.maximum(ped,0)] & (ped>=0)[:,:,None]).any(1); match=(pf[:,None,:]&pf[cand]).sum(2); bonus=(.003 if variant=="C" else .002)*match+(.003 if variant=="C" else .002)*((cr>0)&(cr<=3)); scores['combined']+=bonus
   else: bonus=0
   idx=(np.where(typ[:,None]==0,scores['random'],np.where(typ[:,None]==1,ab-.01*h,np.where(typ[:,None]==2,scores['combined'],ab+.04*nk+.02*fac-.025*h-.05*cr-.075*bad+bonus)))+tie).argmax(1); a=cur;b=cur[cand[np.arange(N),idx]];bad0=bad[np.arange(N),idx];nk0=nk[np.arange(N),idx];cr0=cr[np.arange(N),idx]; parent=np.r_[np.arange(N),np.repeat(np.arange(NC+48,NC+96),2)]; a=a[parent]; b=b[parent]; bad0=bad0[parent]; nk0=nk0[parent]; cr0=cr0[parent]; M=len(parent); ids=(g+1)*stride+np.arange(M);male=parent%2==0;father=np.where(male,a,b);mother=np.where(male,b,a); A[ids,:2]=np.stack([father,mother],1)
   for k in range(1,5):
    l=2**k-2;z=2**k;start=2**(k+1)-2; A[ids,start:start+z]=A[father,l:l+z]; A[ids,start+z:start+2*z]=A[mother,l:l+z]
   species[ids]=np.where(r.random(M)<.5,species[father],species[mother]); pa=A[ids][:,[0,2,6,14,30]]; ps=species[np.maximum(pa,0)]; points=np.zeros((M,25))
   for j,weight in enumerate([5,4,3,3,3]):points[np.arange(M),ps[:,j]]+=(pa[:,j]>=0)*(weight+.0001*(5-j))
   L[ids]=points.argmax(1); S[ids]=r.choice(5,M,p=[.1,.23,.35,.22,.1]); anc=A[ids];safe=np.maximum(anc,0); rr=R[safe];ff=F[safe]; # mark ancestors shared across paternal and maternal sides
   shared=np.zeros((M,62),bool); side=np.concatenate([np.repeat([0,1],2**k) for k in range(5)])
   for j in range(62):shared[:,j]=(anc[:,j]>=0)&((anc[:,j,None]==anc[:,side!=side[j]])).any(1)
   weights=w[None,:,None]*(anc>=0)[:,:,None]*np.where(ff,np.where(shared[:,:,None],fm*2/1.5,fm),1.)*np.where(rr>1,1+.1*nk0[:,None,None],1.); cum=weights.cumsum(1); u=r.random((M,8)); j=(cum<u[:,None,:]*cum[:,-1:,:]).sum(1); q=safe[np.arange(M)[:,None],j]; v=R[q,np.arange(8)]; probs=np.array([.18,.21,.22,.21,.18])*np.exp(3*(v[:,:,None]-1)*np.arange(-2,3)); c=probs.cumsum(2); band=(c<r.random((M,8,1))*c[:,:,-1:]).sum(2); base=widths[S[q]]; low=np.maximum(0,base*.25-.01*nk0[:,None])*mult[cr0,None]; high=np.maximum(0,base*.25+np.array([0,.05,.07])[nk0[:,None]])*mult[cr0,None]; z=(2*(band+r.random((M,8)))/5-1); low=np.where((nk0[:,None]==0)&(~bad0[:,None]),base*(neg/.2/100)*mult[cr0,None],low) if neg else low; high=np.where((nk0[:,None]==0)&(~bad0[:,None]),base*.2*mult[cr0,None],high) if neg else high; low=np.where(bad0[:,None],base*.9*mult[cr0,None],low); high=np.where(bad0[:,None],base*.15*mult[cr0,None],high);
   if useB:
    pp=np.select([v>=1.2,v>=1.1,v>=1.,v>=.9,v>=.8],[.8,.65,.55,.45,.3],default=.2); uu=r.random((M,8)); z=np.where(uu<1-pp,uu/(1-pp)-1,(uu-(1-pp))/pp)
   if synergy:
    paternal=(ff[:,side==0,:] & (anc[:,side==0]>=0)[:,:,None]).any(1); maternal=(ff[:,side==1,:] & (anc[:,side==1]>=0)[:,:,None]).any(1)
    crossfactor=(ff & shared[:,:,None] & (rr>=1.1)).any(1) & ((cr0>0)&(cr0<=3))[:,None]
    relief=.03 if variant=="C" else .02
    low=np.maximum(0,low-relief*(paternal&maternal)-relief*crossfactor)
   inherit=strategy
   if variant in ('A','B','C'):
    pos=np.where(bad0[:,None],.02,np.array([.2,.45,.5])[nk0[:,None]])
    minus=np.where(bad0[:,None],.6,np.array([.4,.35,.3])[nk0[:,None]])
    if variant=='C':pos=pos+np.where(bad0[:,None],0,.05*((paternal&maternal).astype(float)+crossfactor.astype(float)))
    inherit=pos if variant=='A' else np.where(v>=1,pos,minus)
   R[ids]=np.clip((1-inherit+inherit*v)*(1+z*np.where(z<0,low,high)),.7,1.3); F[ids]=r.random((M,8))<np.clip(.05+.5*(R[ids]-1),0,.3); O[ids]=R[ids]+r.normal(0,.06,(M,8)); hp=health[cr0].copy(); hh=(np.array([.1,.05,0,-.05,-.1])[H[a]]+np.array([.1,.05,0,-.05,-.1])[H[b]])/2;hp[:,:2]*=1+hh[:,None];hp[:,3:]*=1-hh[:,None];hp/=hp.sum(1)[:,None]; H[ids]=(r.random(M)[:,None]>hp.cumsum(1)).sum(1);cur=ids[:N].copy(); choices=np.column_stack([cur[NC+48:NC+96],ids[N:].reshape(48,2)]); best=O[choices].mean(2).argmax(1); cur[NC+48:NC+96]=choices[np.arange(48),best]; chosen=np.arange(N); chosen[NC+48:NC+96]=np.where(best==0,np.arange(NC+48,NC+96),N+2*np.arange(48)+best-1); bad0=bad0[chosen];nk0=nk0[chosen];cr0=cr0[chosen]
  print(rep,strategy,flush=True)
cols=['rep','strategy','year','group','mean','sd','below95_pct','above110_pct','frail_pct','healthy_pct','factors','bad_pct','nick_pct','double_pct','cross_pct','above125_pct','cap_stat_pct','p99','max'];df=pd.DataFrame(rows,columns=cols);out=Path(__file__).parent;df.to_csv(out/f'ab_{tag}_genetics.csv',index=False);s=df.groupby(['strategy','year','group']).mean(numeric_only=True).drop(columns='rep');s.to_csv(out/f'ab_{tag}_summary.csv');print(s.xs(100,level='year').round(2).to_string());print(s['mean'].unstack('year').loc[:,[0,10,20,50,100]].round(3))

pd.DataFrame(line_rows,columns=["rep","year","lineage","n","mean"]).to_csv(out/f"balanced_{repstart}_lineages.csv",index=False)
pd.DataFrame(player_rows,columns=["rep","year","player","mean","below95_pct","above110_pct"]).to_csv(out/f"balanced_{repstart}_players.csv",index=False)
