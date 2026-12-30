"use strict";
globalThis.VM=(()=>{
  const slot="atlas.vm.access";
  const login=()=>{sessionStorage.removeItem(slot);location.replace('/login.html?return='+encodeURIComponent(location.pathname))};
  async function call(action,body={},signal){
    const response=await fetch('/vm/'+action,{method:'POST',cache:'no-store',credentials:'omit',redirect:'error',
      headers:{'X-Atlas':sessionStorage.getItem(slot)||'','Content-Type':'application/json'},
      signal:signal||AbortSignal.timeout(25000),body:JSON.stringify(body)});
    if(response.status===401&&location.pathname!=='/login.html')login();
    const data=await response.json();
    if(!response.ok)throw Object.assign(Error(data.message||'操作失败'),{status:response.status});
    return data;
  }
  if(location.pathname==='/login.html'){
    document.getElementById('login').onsubmit=async e=>{
      e.preventDefault();const f=e.target;
      sessionStorage.setItem(slot,f.elements.code.value.trim());f.elements.code.value='';
      try{await call('status');
        const path=new URLSearchParams(location.search).get('return');
        location.replace(['/t.html','/','/index.html','/mail.html'].includes(path)?path:'/t.html');
      }catch{sessionStorage.removeItem(slot);document.getElementById('error').textContent='访问码不匹配或服务未就绪。'}
    };
  }else if(!sessionStorage.getItem(slot))login();
  return {call,login};
})();
