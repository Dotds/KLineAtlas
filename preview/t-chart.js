"use strict";
globalThis.TChart = function createChart(chart,info) {
  const colors={up:"#e24a5c",down:"#13a18a",grid:"#eaeff5",axis:"#7788a0",blue:"#477bdb",orange:"#d88733"};
  const fmt=(t,full=false)=>new Date(t+28800000).toISOString().slice(full?5:11,16).replace("T"," ");
  let current,scale=1,cursor=null,drawHover,hit;
  function draw(){
    const w=chart.clientWidth,h=chart.clientHeight;
    if(!current||!w||!h)return;
    const {data,analysis:a,price,inspect}=current;
    const p=inspect||a.p, end=inspect?p.i:data.rows.length-1;
    const decimals=data.precision, right=w-Math.max(61,price(p.c).length*7+15);
    const top=23,base=h-78,vol=h-25;
    const count=Math.min(end+1,Math.max(18,Math.floor((right-12)/(w<500?7:8.5)/scale)));
    const start=end+1-count, rows=data.rows.slice(start,end+1);
    const highest=Math.max(...rows.map(b=>b.h),p.high),lowest=Math.min(...rows.map(b=>b.l),p.low);
    const range=highest-lowest || highest*.01;
    const volume=Math.max(...rows.map(b=>b.v),1),dx=(right-10)/count;
    const x=i=>6+(i-start+.5)*dx,y=v=>top+(highest-v)/range*(base-top);
    let out='<svg class="plot" width="100%" height="100%" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">';
    const line=(a,b,c,d,color,style='')=>'<line x1="'+a+'" y1="'+b+'" x2="'+c+'" y2="'+d+'" stroke="'+color+'" '+style+'/>';
    const txt=(px,py,label,fill,anchor="start",size=11)=>'<text x="'+px+'" y="'+py+'" fill="'+fill+'" text-anchor="'+anchor+'" font-size="'+size+'" font-family="Arial,PingFang SC,sans-serif">'+label+'</text>';
    const rect=(x0,y0,width,height,fill,r=0,alpha=1)=>'<rect x="'+x0+'" y="'+y0+'" width="'+width+'" height="'+height+'" rx="'+r+'" fill="'+fill+'" opacity="'+alpha+'"/>';
    const last=rows.at(-1),lastY=y(last.c),lastColor=last.c>=last.o?colors.up:colors.down;
    const n=base<230?4:6;
    for(let i=0;i<=n;i++){
      const v=highest-range*i/n, py=y(v);
      out+=line(0,py,right,py,colors.grid);
      if(Math.abs(py-lastY)>17)out+=txt(w-3,py+4,v.toFixed(decimals),colors.axis,"end");
    }
    const gridCount=Math.max(2,Math.floor(right/(data.step>=3600000?94:75)));
    for(let j=0;j<gridCount;j++){
      const i=start+Math.floor(count*(j+.5)/gridCount);
      out+=line(x(i),top-10,x(i),vol,colors.grid);
      out+=txt(x(i),h-7,fmt(data.rows[i].t,data.step>=3600000),colors.axis,"middle",10.5);
    }
    out+=line(0,base+16,right,base+16,colors.grid)+line(0,vol,right,vol,colors.grid);
    for(const [value,inner,col] of [[p.high,p.upper,colors.orange],[p.low,p.lower,colors.blue]]){
      const left=Math.max(0,x(p.i-24)-dx/2);
      out+=rect(left,Math.min(y(value),y(inner)),right-left,Math.max(2,Math.abs(y(value)-y(inner))),col,0,.12);
      out+=line(left,y(value),right,y(value),col,'stroke-dasharray="4 3"');
    }
    let ma="";
    const width=Math.max(1,Math.min(dx*.7,14));
    rows.forEach((b,k)=>{
      const i=k+start, px=x(i),color=b.c>=b.o?colors.up:colors.down;
      const size=33*b.v/volume;
      if(!b.closed)out+=rect(px-dx/2,top-8,dx,vol-top+8,"#f5a12b",0,.08);
      out+=line(px,y(b.h),px,y(b.l),color);
      out+=rect(px-width/2,Math.min(y(b.o),y(b.c)),width,Math.max(1,Math.abs(y(b.o)-y(b.c))),color,.45,b.closed?1:.48);
      out+=rect(px-width/2,vol-size,width,size,color,0,.50);
      if(i>=19){
        const avg=data.rows.slice(i-19,i+1).reduce((s,b)=>s+b.c,0)/20;
        ma+=(ma?" L":"M")+px+" "+y(avg);
      }
    });
    out+='<defs><clipPath id="range"><rect width="'+right+'" height="'+(base+10)+'"/></clipPath></defs>';
    out+='<path d="'+ma+'" clip-path="url(#range)" stroke="#9971ca" fill="none" stroke-width="1.4"/>';
    out+=txt(w-2,vol-12,"量 · 张",colors.axis,"end",10);
    for(const event of a.events){
      if(event.i<start||event.i>end)continue;
      const upper=event.kind==="upper", color=upper?colors.orange:colors.blue;
      const px=x(event.i),py=y(upper?data.rows[event.i].h:data.rows[event.i].l);
      const off=upper?-1:1;
      out+='<path d="M'+px+' '+(py+off*3)+'l-4 '+(off*7)+'h8Z" fill="'+color+'"><title>'+fmt(event.t+data.step,true)+' '+event.label+'</title></path>';
    }
    const newest=a.events.findLast(e=>e.i>=start && e.i<=end);
    if(newest && newest.i>=end-12 && right>220){
      const up=newest.kind==="upper",pos=x(newest.i);
      const left=Math.max(2,Math.min(right-64,pos-61));
      const py=up?Math.max(10,y(data.rows[newest.i].h)-13):Math.min(base+7,y(data.rows[newest.i].l)+13);
      if(left>100)out+=rect(left,py-10,55,18,up?"#fff1df":"#e9f1ff",4,.97)+txt(left+27,py+3,newest.label,up?"#a8570a":"#2b60bb","middle",11);
    }
    const zoneWidth=Math.max(70,Math.min(right*.55,(price(p.high).length+4)*7+24));
    for(const [label,value,col] of [["压力",p.high,"#af570b"],["支撑",p.low,"#3066ce"]]){
      const py=label==="压力"?Math.max(10,y(value)-12):Math.min(base+10,y(value)+12);
      out+=rect(1,py-9,zoneWidth,18,"white",4,.94)+txt(6,py+4,label+" "+price(value),col,"start",11);
    }
    out+=line(0,lastY,right,lastY,lastColor,'stroke-dasharray="3 3" opacity=".72"');
    out+=rect(right,lastY-10,w-right,20,lastColor,3)+txt((w+right)/2,lastY+4,price(last.c),"white","middle",11);
    if(inspect)out+=line(x(end),0,x(end),vol,"#718aba",'stroke-dasharray="3 3"');
    out+='<g id="hair"></g></svg>';
    chart.innerHTML=out;
    chart.setAttribute("aria-label","压力 "+price(p.high)+"，支撑 "+price(p.low)+"，"+fmt(last.t,true)+" 开盘，"+(last.closed?"已收盘":"未收盘"));
    hit=px=>Math.max(start,Math.min(end,start+Math.floor((px-6)/dx)));
    drawHover=i=>{
      const j=i==null?end:Math.max(start,Math.min(end,i));
      const b=data.rows[j];
      info.innerHTML='<span>'+fmt(b.t,true)+'</span>'+["开","高","低","收"].map((s,k)=>'<span>'+s+' <b>'+price([b.o,b.h,b.l,b.c][k])+'</b></span>').join('')+
        '<span class="'+(b.closed?'':'pending')+'">'+(b.closed?'已收盘':'未收盘')+'</span>';
      const px=x(j), py=y(b.c);
      const hair=chart.querySelector("#hair");
      hair.innerHTML=i==null?"":line(px,0,px,vol,"#607799",'stroke-dasharray="3 3"')+
        line(0,py,right,py,"#607799",'stroke-dasharray="3 3"')+
        '<circle cx="'+px+'" cy="'+py+'" r="3" fill="#315de2" stroke="#fff"/>';
      cursor=i==null?null:j;
    };
    drawHover(cursor);
  }
  chart.addEventListener("pointermove",e=>{if(current)drawHover(hit(e.clientX-chart.getBoundingClientRect().left))});
  chart.addEventListener("pointerleave",()=>{if(current)drawHover(null)});
  chart.addEventListener("keydown",e=>{
    if(!current)return;
    if(e.key==="Escape")drawHover(null);
    if(["ArrowLeft","ArrowRight"].includes(e.key)){
      e.preventDefault();drawHover((cursor??hit(Infinity))+(e.key==="ArrowLeft"?-1:1));
    }
  });
  new ResizeObserver(draw).observe(chart);
  return {show(v){current=v;cursor=null;draw()},clear(){current=null;cursor=null;info.textContent="";chart.replaceChildren()},
    zoom(factor){scale=Math.max(.55,Math.min(2.2,scale*factor));draw()}};
};
