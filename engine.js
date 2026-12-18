/* Causal price structure rules. All indices denote bar openings in the supplied window. */
'use strict';
globalThis.AtlasEngine = (() => {
  const titles = {support:'支撑形成',resistance:'压力形成',up:'突破确认',down:'跌破确认',
    hold:'回踩守住',reject:'反抽受阻',fail:'突破失效',recover:'跌破失效',expire:'观察到期'};
  function volume(rows,i) {
    if(i<20 || rows[i].v==null)return null;
    const v=rows.slice(i-20,i).map(b=>b.v);
    if(v.some(x=>x==null))return null;
    v.sort((a,b)=>a-b);
    return v[9]+v[10]>0 ? 2*rows[i].v/(v[9]+v[10]) : null;
  }
  function analyse(rows,tick=.01) {
    if(!(tick>0&&Number.isFinite(tick)))throw Error('价格步长无效');
    let zones=[],tracking=[],atr=0;
    const events=[],pivots={h:[],l:[]},ranges=[];
    for(let i=0;i<rows.length;i++) {
      const b=rows[i];
      if(!b.closed)break;
      const prev=rows[i-1]?.c??b.o;
      ranges.push(Math.max(b.h-b.l,Math.abs(prev-b.h),Math.abs(prev-b.l)));
      if(i<4)continue;
      if(i>=15)atr=ranges.slice(i-14,i).reduce((x,y)=>x+y,0)/14;
      function emit(kind,z,origin=null) {
        const event={kind,title:titles[kind],zone:z,i,t:b.t,c:b.c,origin,atr,ratio:volume(rows,i)};
        events.push(event);
        return event;
      }
      tracking=tracking.filter(w=>{
        const {zone:z,i:start}=w.event,up=z.side==='h';
        if(up?b.c<z.low:b.c>z.high){emit(up?'fail':'recover',z,start);return false}
        if(!w.tested && b.h>=z.low && b.l<=z.high && (up?b.c>z.high:b.c<z.low)){
          emit(up?'hold':'reject',z,start);w.tested=true;
        }
        if(i-start>=10){if(!w.tested)emit('expire',z,start);return false}
        return true;
      });
      zones=zones.filter(z=>i-z.a<120);
      for(const side of ['h','l']){
        const j=i-2,price=rows[j][side],sign=side==='h'?1:-1;
        if(![-2,-1,1,2].every(k=>sign*(price-rows[j+k][side])>0))continue;
        const candidates=pivots[side].filter(a=>i-a<120);
        pivots[side]=[...candidates,j];
        if(!atr)continue;
        const a=candidates.findLast(k=>j-k>=5&&Math.abs(rows[k][side]-price)<=atr*.5);
        if(a==null)continue;
        const center=(price+rows[a][side])/2,half=Math.max(2*tick,atr*.25);
        const z={side,a,b:j,at:i,low:center-half,high:center+half};
        // Keep the earliest confirmed boundaries while that area is active.
        if(zones.some(v=>v.side===side && v.high>=z.low && v.low<=z.high))continue;
        zones.push(z);emit(side==='h'?'resistance':'support',z);
      }
      zones=zones.filter(z=>{
        const up=z.side==='h',limit=up?z.high+.1*atr:z.low-.1*atr;
        if(up?b.c<=limit:b.c>=limit)return true;
        if(up?prev<=limit:prev>=limit){
          tracking.push({event:emit(up?'up':'down',z),tested:false});
        }
        return false;
      });
    }
    return {events,zones,tracking,atr};
  }
  return {analyse,titles,volume};
})();
