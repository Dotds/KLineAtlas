"use strict";
const by=id=>document.getElementById(id);
const date=ms=>ms?new Date(ms+28800000).toISOString().slice(5,19).replace('T',' '):'尚无';
function row(parent,title,value,status=''){
  const r=document.createElement('div'),b=document.createElement('b');
  b.className=status;b.textContent=value;r.append(title,b);parent.append(r);
}
async function load(){
  try{
    const s=await VM.call('status');
    by('delivery').textContent=(!s.mailConfigured?'邮件待配置':s.mailError?'投递异常 · '+s.mailError:'邮件已配置')+
      '　待发 '+s.waiting+'　待处理 '+s.failed+'　上次提交 '+date(s.lastSent);
    by('channels').replaceChildren();by('events').replaceChildren();
    for(const [label,info] of [['OKX · 做 T',s.monitor.okx],['币安 · 启用规则 '+s.enabled+' 条',s.monitor.desk]]){
      const status=(!info||Date.now()-info.at>90000)?'待核对':info.errors?'部分或全部数据异常':'运行中';
      row(by('channels'),label,status+'　'+date(info?.at));
    }
    const types={sent:'已提交',sending:'正在发送',queued:'排队中',blocked:'配置或投递失败',uncertain:'结果未知，请核对收件箱'};
    for(const event of s.recent)row(by('events'),date(event.at)+'　'+event.title,types[event.status],event.status);
    if(!s.recent.length)by('events').textContent='暂无通知';
  }catch{by('delivery').textContent='无法读取投递状态，请检查服务连接。';by('channels').replaceChildren()}
}
by('refresh').onclick=load;by('logout').onclick=VM.login;load();
