import numpy as np,pandas as pd
import sys
BASE_GAIN=3.8; rep=int(sys.argv[1])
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
  tech=training & adult & (u[2]<skill); training &= ~tech; skills+=tech; train+=training; resting=~(training|tech|event); rest+=resting&available; fatigue[resting]=np.maximum(0,fatigue[resting]-rec[resting]); gain=BASE_GAIN*np.array([0,.6,1,1.35])[intensity]*eff*(P[ix,k]/600)*(speed[ix,k]*(1+facility_step*(fac[:,0]-1)) if adult else nursery); gain*=np.interp(a[ix,k]/P[ix,k],[0,.8,.85,.9,.95,.98,.99,1],[1,1,.95,.85,.70,.45,.35,.30]); a[ix,k]+=np.where(training,np.maximum(0,np.minimum(gain,room[ix,k])),0)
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


NC=2173; N=2413
co=np.load(Path(__file__).parent/f'balanced_cohort_{rep}.npz'); pot=co['pot']; health=co['health']; typ=co['typ']; p=pot.mean(1)*100
comparisons=[]; tierrows=[]
for style in range(5):
 act,bf,inj,lost,days,events,mr,peak=train_cohort(pot,health,20,rep,typ,'C',style); cpu=peak[:NC]; p99=np.quantile(cpu,.99)
 for j in range(5):
  sl=slice(NC+j*48,NC+(j+1)*48); x=peak[sl]; rr=mr[sl]; comparisons.append([BASE_GAIN,rep,style,j,p[sl].mean(),act[sl].mean(),x.mean(),100*np.searchsorted(np.sort(cpu),x).mean()/NC,100*(x>p99).mean(),cpu.mean(),p99,100*rr.mean(),100*rr.max(),100*(rr>=.95).mean(),100*(rr>=1-1e-9).mean(),inj[sl].mean(),events[sl].mean(),lost[sl].mean(),days[sl].mean()])
 for tier in [0,1,2,3,4]:
  m=np.arange(N)<NC
  if tier<4:m &= bf==[1,1.01,1.03,1.05][tier]
  tierrows.append([BASE_GAIN,rep,style,tier,m.sum(),p[m].mean(),act[m].mean(),peak[m].mean(),100*mr[m].mean(),inj[m].mean()])
 print(BASE_GAIN,rep,style,flush=True)
pd.DataFrame(comparisons,columns=['gain','rep','style','player','potential','final','peak','above_cpu_pct','top1_pct','cpu_peak','cpu_p99','peak_reach','max_reach','reach95_pct','reach100_pct','injuries','events','lost','train']).to_csv(Path(__file__).parent/f'balanced_training_{rep}_comparison.csv',index=False)
pd.DataFrame(tierrows,columns=['gain','rep','style','tier','n','potential','final','peak','peak_reach','injuries']).to_csv(Path(__file__).parent/f'balanced_training_{rep}_tiers.csv',index=False)
