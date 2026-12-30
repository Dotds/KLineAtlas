from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

root = Path(__file__).resolve().parent
temp = tempfile.TemporaryDirectory(dir=root)
web = Path(temp.name)
subprocess.run([sys.executable, str(root.parent / "preview/build.py"), str(web)], check=True)
for name in ("vm.js","vm.css","login.html","mail.html","delivery.js"):
    shutil.copyfile(root/"web"/name,web/name)

def edit(file,pairs):
 p=web/file
 s=p.read_text()
 for a,b in pairs:
  assert a in s,a
  s=s.replace(a,b)
 p.write_text(s)
edit('index.html',[('<script src="./instruments.js">','<script src="./vm.js"></script><script src="./instruments.js">')])
edit('plot.js',[('window.open("./t.html", "_blank", "noopener")','location.assign("./t.html")')])
p=web/'local.js'
s=p.read_text()
s=s[:s.index('    if (path === "me/alerts")')]+'''    if (path === "me/alerts") {
      const rule = b && !b.id ? {...b,tick:obj(b.instrument)?.step} : b;
      return VM.call("alerts",{method,rule,match:h["If-Match"]});
    }
    if (path === "me/inbox")return VM.call("inbox",{summary:q.has("summary"),id:get?null:b.id});
'''+s[s.index('    fail("此功能需要正式账户服务");'):]
s=s.replace('    setInterval(poll, 12000);','    // Only the VM evaluates alerts and writes the inbox.')
s=s.replace('仅保存在这台设备','虚拟机提醒 · 个人工作台').replace('自选、画线、提醒和笔记保存在当前浏览器。','自选、画线和笔记保存在当前浏览器，提醒和站内消息保存在虚拟机。').replace('前台提醒依赖网络和当前页面。','邮件提醒由虚拟机持续核对。').replace('切到后台、进入盲盘或刷新后，恢复时从新基准开始。','离开页面后服务器仍按规则核对。')
s=s.replace('个人体验 · 0.10.0-alpha.40','虚拟机版 · 0.10.0-alpha.41')
p.write_text(s)
edit('panels.js',[('仅在前台打开此页时轮询，切换至盲盘、后台或关闭页面会暂停。','虚拟机持续核对，关页后继续运行。静默时段仍发邮件。 <a href="./mail.html">查看邮件状态</a>'),('冻结行情、自选和提醒。','冻结本页行情和自选，虚拟机提醒仍运行。')])
edit('t.html',[
 ('<script src="t-market.js">','<script src="vm.js"></script><script src="t-market.js">'),
 ('</head>','<link rel="stylesheet" href="./vm.css"></head>'),
 ('<div id="connection"', '<a href="/mail.html" id="deliveryLink">邮件</a><div id="connection"'),
 ('仅在本页前台刷新 · 无自动交易','虚拟机后台监测 · 不下单'),
 ('刷新后恢复默认参数，不读取个人费率。','参数保存在虚拟机，不读取个人费率。'),
 ('浮亏筛选仅提醒亏损仓位，其他筛选提醒全部适用仓位。首次加载、恢复前台和切周期不补报。','筛选只影响前台提示。邮件默认覆盖所有适用多仓和四个周期，已记录减仓的合约只跟踪记录周期。'),
 ('后台或断线暂停提示','断线时暂停对应提示'),
 ('记录仅存在当前页面，刷新或关闭会清除。','记录保存在虚拟机，关页后继续跟踪。'),
 ('只在本页记录，绝不下单。','仅记录实际成交，绝不下单。')
])
p=web/'t-ui.js';s=p.read_text()
s=s[:s.index('  const token=')]+'''  const local=true;
  let settingsRev=0;
'''+s[s.index('  const chart='):]
s=s[:s.index('  async function request(')]+'''  async function request(path,signal){
    const timeout=AbortSignal.timeout(28000);
    const combined=AbortSignal.any([signal,timeout]);
    if(path==="positions")return VM.call("portfolio",{},combined);
    const q=new URLSearchParams(path.split("?")[1]);
    return VM.call("bars",{id:q.get("id"),frame:q.get("frame")},combined);
  }
'''+s[s.index('  function suspend()'):]
s=s.replace('items=portfolio.items.sort', '''if(portfolio.settingsRev>=settingsRev){
          settingsRev=portfolio.settingsRev;cfg=portfolio.settings;records.clear();
          for(const [id,record] of Object.entries(portfolio.records))records.set(id,record);
          for(const [id,d] of snap)if(d.rows)recompute(id,d);
        }
        const monitor=portfolio.monitor;
        $("deliveryLink").textContent=(!monitor.mailConfigured||monitor.failed||monitor.mailError)?"邮件待查":"邮件";
        items=portfolio.items.sort''')
s=s.replace('仅本页有效。','虚拟机已记录。').replace('仅记录你已完成的操作，本页不会下单。','仅记录实际成交。关闭页面后邮件提醒继续。')
s=s.replace('    $(\'clear\').hidden=!mark;',"""    $('clear').hidden=!mark;
    $('clear').disabled=busy||!!inspectTime||!a;""")
s=s.replace("if((!a||inspectTime||busy)&&action!=='clear')return;","if(!a||inspectTime||busy)return;")
s=s.replace("manual={action,id,frame,asOf:a?.asOf};","manual={action,id,frame,asOf:a?.asOf,rev:settingsRev,at:records.get(id)?.at};")

s=s.replace("f.chime.checked=chime;","$('settings').dataset.rev=String(settingsRev);f.chime.checked=chime;")
s=s.replace("$('costForm').onsubmit=e=>", "$('costForm').onsubmit=async e=>")
s=s.replace('E.thresholds(1,updated);cfg=updated;',"""E.thresholds(1,updated);
    try{
      const saved=await VM.call("settings",{...updated,rev:Number($('settings').dataset.rev)});
      settingsRev=saved.rev;cfg=updated;
    }catch{ $('settings').close();toast('参数未保存，请核对服务后重试。');sync();return }""")
s=s.replace("$('recordForm').onsubmit=e=>","$('recordForm').onsubmit=async e=>")
a=s.index('      records.set(id,{price,at:')
b=s.index('    if(snap.get(id)?.rows)',a)
s=s[:a]+'''    }
    const button=$('saveEntry');button.disabled=true;
    try{
      const saved=await VM.call("record",{...manual,price:Number(e.target.elements.price.value)});
      records.clear();
      for(const [code,record] of Object.entries(saved.records))records.set(code,record);
      settingsRev=saved.rev;
    }catch{
      $('entry').close();toast('记录未保存，持仓或版本可能已经变化，请重新核对。');sync();return;
    }finally{button.disabled=false}
'''+s[b:]
s=s.replace("  if(new URLSearchParams(location.search).get('from')==='8740'&&local)$('desk').href='http://127.0.0.1:8740/';","")
s=s.replace("从保存后的完整 K 线开始核对。':'这将清除当前合约的本轮记录，重新等待减仓形态。';","从保存后开盘的完整 K 线开始核对。':action==='finish'?'确认你已自行接回，结束本轮跟踪。':'撤销本轮记录，停止接回跟踪。';")
p.write_text(s)

target = Path(sys.argv[1]).resolve() if len(sys.argv) == 2 else root / 'app/web'
target.mkdir(exist_ok=True)
for src in web.iterdir():
    dest = target / src.name
    if dest.is_symlink():
        raise ValueError("Refusing symlink in generated web directory")
    shutil.copyfile(src,dest)
temp.cleanup()
