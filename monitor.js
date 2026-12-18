'use strict';
globalThis.AtlasMonitor=(()=>{
  // Build a baseline on first observation. Replay, reconnects and a late refresh cannot create old alerts.
  function create(){
    let last=0,inside=new Set(),seen=new Set();
    function feed(rows,result,{levels=true,events=true,threshold=.003}={}){
      const end=rows.findLast(b=>b.closed);
      if(!end)return [];
      const out=[],p=rows.at(-1).c,near=new Set();
      if(last&&end.t>last&&events){
        for(const e of result.events.filter(e=>e.t===end.t&&['up','down','hold','reject','fail','recover'].includes(e.kind))){
          const id=e.kind+'/'+e.t+'/'+e.zone.low;
          if(seen.has(id))continue;
          seen.add(id);
          const strong=e.ratio>=1.5&&['up','down'].includes(e.kind);
          out.push({title:(strong?'放量':'')+e.title,price:e.c,t:e.t});
        }
      }
      for(const z of result.zones){
        const key=z.side+'/'+z.low+'/'+z.high;
        if(Math.max(0,z.low-p,p-z.high)/p<=threshold){
          near.add(key);
          if(last&&levels&&!inside.has(key)&&!seen.has(key)){
            out.push({title:z.side==='h'?'接近压力':'接近支撑',price:p,t:rows.at(-1).t});
            seen.add(key);
          }
        }
      }
      if(seen.size>500)seen=new Set([...seen].slice(-250));
      inside=near;last=Math.max(last,end.t);
      return out;
    }
    return {feed};
  }
  function crossing(prev,next,level){
    if(!Number.isFinite(prev)||!Number.isFinite(next)||!Number.isFinite(level)||!(level>0))return '';
    return prev<level&&next>=level?'上穿目标价':prev>level&&next<=level?'下穿目标价':'';
  }
  return {create,crossing};
})();
