'use strict';
globalThis.AtlasChart=(()=>{
  const colors=['#079683','#d58528','#375bd4','#8170bc'];
  const major=e=>!['support','resistance','expire'].includes(e.kind);
  const fmt=x=>x.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:x<1?7:2});
  const iso=t=>new Date(t).toISOString().slice(0,16).replace('T',' ');
  function nearest(result,close){
    return ['l','h'].map(side=>result.zones.filter(z=>z.side===side)
      .sort((a,b)=>Math.abs(a.low+a.high-2*close)-Math.abs(b.low+b.high-2*close))[0]);
  }
  function draw({rows,result,focus,width,height,limit,line=false,format=fmt,visible=[true,true,true,true]}) {
    const W=Math.max(250,width),H=Math.max(300,height),left=16,right=W-85;
    const start=Math.max(0,rows.length-limit),bars=rows.slice(start),last=bars.at(-1);
    const step=(right-left)/Math.max(bars.length,Math.min(limit,32));
    const x=i=>left+(i-start+.5)*step;
    const min=Math.min(...bars.map(b=>b.l)),max=Math.max(...bars.map(b=>b.h));
    const span=max-min||max*.01;
    const volumes=bars.some(b=>b.v!=null),vmax=Math.max(1,...bars.map(b=>b.v??0));
    const top=42,bottom=H-(volumes?108:51),y=p=>top+(max-p)/span*(bottom-top);
    const tick='#77869a',grid='#ebeff5',blue=colors[2];
    const path=(a,b,c,d,color,extra='')=>'<path d="M'+a+' '+b+'L'+c+' '+d+'" stroke="'+color+'" '+extra+'/>';
    const text=(a,b,label,color=tick,extra='')=>'<text x="'+a+'" y="'+b+'" fill="'+color+'" '+extra+'>'+label+'</text>';
    const box=(a,b,w,h,color,r=0)=>'<rect x="'+a+'" y="'+b+'" width="'+w+'" height="'+h+'" rx="'+r+'" fill="'+color+'"/>';
    const dot=(i,p,c,r=3)=>'<circle cx="'+x(i)+'" cy="'+y(p)+'" r="'+r+'" stroke="'+c+'" stroke-width="1.8" fill="white"/>';
    let svg='<svg viewBox="0 0 '+W+' '+H+'" font-size="11.5" xmlns="http://www.w3.org/2000/svg">';
    const n=H>420?5:4;
    for(let j=0;j<=n;j++){
      const price=max-j*span/n,h=y(price);
      svg+=path(left,h,right,h,grid);
      if(Math.abs(h-y(last.c))>=19)svg+=text(right+9,h+4,format(price));
    }
    const timed=last.t-bars[0].t<86400000;
    for(let i=start;i<rows.length;i+=Math.max(1,Math.ceil(85/step))){
      const label=iso(rows[i].t);
      svg+=path(x(i),top-10,x(i),H-29,grid);
      svg+=text(x(i)-6,H-10,timed?label.slice(11):label.slice(2,10));
    }
    const zones=nearest(result,last.c).filter(Boolean);
    if(focus&&visible[2]&&!zones.includes(focus.zone))zones.push(focus.zone);
    for(const z of zones){
      const type=+(z.side==='h'),c=colors[type];
      if(!visible[type]||z.high<min-span*.05||z.low>max+span*.05)continue;
      // Only draw the band forward from confirmation, never from its first touch.
      const a=x(Math.max(z.at,start)),h=Math.max(12,y(z.high)),end=Math.min(bottom+20,y(z.low));
      svg+=box(a,h,right-a,Math.max(2,end-h),c+'1c')+path(a,h,right,h,c,'stroke-dasharray="4 4"')
        +path(a,end,right,end,c,'stroke-dasharray="4 4"');
      for(const i of [z.a,z.b])if(i>=start)svg+=dot(i,rows[i][z.side],c);
    }
    if(volumes)svg+=path(left,H-84,right,H-84,grid)+text(right+8,H-65,'VOL');
    const ma=[],curve=[];
    for(let i=start;i<rows.length;i++){
      const b=rows[i],c=b.c>=b.o?'var(--up)':'var(--down)',a=x(i),w=Math.max(1,Math.min(16,step*.68));
      if(i>=9){
        const mean=rows.slice(i-9,i+1).reduce((s,t)=>s+t.c,0)/10;
        ma.push(a+','+y(mean));
      }
      if(line)curve.push(a+','+y(b.c));
      else svg+='<g opacity="'+(b.closed?1:.5)+'">'+path(a,y(b.h),a,y(b.l),c,'stroke-width="1.1"')
        +box(a-w/2,Math.min(y(b.o),y(b.c)),w,Math.max(1.1,Math.abs(y(b.o)-y(b.c))),c,.7)+'</g>';
      if(b.v!=null){
        const h=46*b.v/vmax;
        svg+='<g opacity=".38">'+box(a-w/2,H-29-h,w,h,c,1)+'</g>';
      }
    }
    svg+='<defs><clipPath id="priceArea">'+box(left,8,right-left,bottom+21,'white')+'</clipPath></defs>';
    for(const [points,c] of [[visible[3]?ma:[],colors[3]],[curve,blue]])
      if(points.length)svg+='<polyline clip-path="url(#priceArea)" points="'+points.join(' ')+'" stroke="'+c+'" fill="none" stroke-width="1.6" stroke-linejoin="round"/>';
    const live=y(last.c),ink=last.c>=last.o?'var(--up)':'var(--down)';
    svg+=path(left,live,right,live,ink,'stroke-dasharray="3 4"')+box(right,live-10,82,20,ink,4)
      +text(right+41,live+4,format(last.c),'white','text-anchor="middle" font-weight="600"');
    const {events}=result;
    const labels=[];
    if(visible[2])for(const e of [focus,...events.filter(major).reverse()]){
      if(!e||e.i<start||labels.some(v=>v.i===e.i))continue;
      const down=['fail','down','reject','support'].includes(e.kind);
      const p=down?rows[e.i].l:rows[e.i].h,a=x(e.i);
      const l=Math.min(right-71,Math.max(left,a-35));
      const cluster=bars.filter((_,j)=>x(start+j)>=l-step/2&&x(start+j)<=l+71+step/2);
      const h=down?Math.max(...cluster.map(b=>y(b.l)))+9:Math.min(...cluster.map(b=>y(b.h)))-32;
      if(labels.some(v=>Math.abs(v.l-l)<76&&Math.abs(v.h-h)<28))continue;
      const c=e===focus?blue:down?'#795197':'#375e96';
      svg+='<g data-event="'+events.indexOf(e)+'" style="cursor:pointer">'+path(a,y(p),a,h+11,c)+dot(e.i,p,c)
        +box(l,h,71,22,c,6)+text(l+35.5,h+15,e.title,'white','text-anchor="middle" font-weight="600"')+'</g>';
      labels.push({i:e.i,l,h});
      if(labels.length>=Math.max(2,Math.floor(W/205)))break;
    }
    svg+='<path id="guide" stroke="#627087" stroke-dasharray="3 3" pointer-events="none"/></svg>';
    return {svg,x,at:px=>Math.max(start,Math.min(rows.length-1,start+Math.floor((px-left)/step)))};
  }
  return {colors,fmt,iso,nearest,draw,major};
})();
