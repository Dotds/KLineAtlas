"""Render the planning review with Pycairo and Noto Sans CJK SC."""
import math
import re
import cairo
from plan import ROOT, PDF, collect

data = collect()
W, H, L, R = 640, 900, 42, 598
INK, MUTED, DIM = "#132848", "#445973", "#586E88"
BLUE, TEAL, RED = "#2250CB", "#05775F", "#CA4554"
LINE, WHITE, SKY, ICE = "#DAE3F0", "#FFFFFF", "#EFF4FF", "#F6F8FC"
FONT = "Noto Sans CJK SC"
doc = cairo.PDFSurface(str(ROOT / PDF), W, H)
doc.set_metadata(cairo.PDF_METADATA_TITLE,"烛图 KLineAtlas | 产品设计与十二版需求规划")
doc.set_metadata(cairo.PDF_METADATA_AUTHOR,"KLineAtlas")
doc.set_metadata(cairo.PDF_METADATA_CREATE_DATE,"2026-12-21T00:00:00Z")
c = cairo.Context(doc)
page = 0
errors = []


def color(v):
    c.set_source_rgb(*[int(v[i:i+2],16)/255 for i in (1,3,5)])


def box(x,y,w,h,col,r=0):
    c.new_path()
    color(col)
    if not r:
        c.rectangle(x,y,w,h)
    else:
        for cx,cy,a in [(x+w-r,y+r,-90),(x+w-r,y+h-r,0),(x+r,y+h-r,90),(x+r,y+r,180)]:
            c.arc(cx,cy,r,math.radians(a),math.radians(a+90))
        c.close_path()
    c.fill()


def rule(y,x=L,w=R-L):
    box(x,y,w,.65,LINE)


def label(x,y,txt,size=11,w=None,col=INK,b=False,align="left",gap=1.8,maxh=None,draw=True):
    t = str(txt).replace("`","")
    c.select_font_face(FONT, cairo.FONT_SLANT_NORMAL, cairo.FONT_WEIGHT_BOLD if b else cairo.FONT_WEIGHT_NORMAL)
    c.set_font_size(size)
    width = lambda v: c.text_extents(v).x_advance
    lines, line = [], ""
    for v in re.findall(r"[a-zA-Z0-9_./-]+|.", t):
        if w and width(line+v)>w and line:
            carry = ""
            if v in "。，、！：」）】？%" or line[-1] in "「（【":
                carry,line = line[-1],line[:-1]
            lines.append(line.rstrip())
            line = carry+v.lstrip()
        else:
            line += v
    lines.append(line)
    advance = size*1.24+gap
    height = len(lines)*advance-gap+1
    for i,v in enumerate(lines):
        row = width(v)
        dx = 0 if align=="left" else (w-row) / (2 if align=="center" else 1)
        if (maxh and height>maxh) or y+height>H or x+dx+row>W+1 or (w and row>w+.2):
            errors.append((page,t[:34],row,round(height),maxh))
        if draw:
            color(col)
            c.move_to(x+dx,y+size*1.12+i*advance)
            c.show_text(v)
    return height


def link(x,y,w,h,to):
    dest = "page="+str(to)+" pos=[0 0]" if isinstance(to,int) else "uri='"+to+"'"
    c.tag_begin(cairo.TAG_LINK, f"rect=[{x} {y} {w} {h}] "+dest)
    c.tag_end(cairo.TAG_LINK)


def begin(name,kicker,head=True):
    global page
    page += 1
    doc.add_outline(cairo.PDF_OUTLINE_ROOT, name, f"page={page} pos=[0 0]", cairo.PDFOutlineFlags.OPEN)
    box(0,0,W,H,WHITE)
    if head:
        box(L,31,4,13,BLUE)
        label(L+11,28,"烛图    /    KLINEATLAS",9.3,col=BLUE,b=True)
        label(290,28,kicker,9,R-290,DIM,True,"right")
        rule(58)
    rule(853)
    label(L,863,"产品规划  1.0      /      2026.12.21      /      规划稿，功能以版本交付为准",8.6,460,DIM)
    label(R-90,861,f"{page:02}   /   19",10,90,BLUE,True,"right")
    if page>2:
        link(L,25,155,23,2)


def end():
    c.show_page()


def head(t,s):
    label(L,73,t,23,R-L,INK,True,maxh=38)
    label(L,116,s,10.5,R-L,MUTED,maxh=39)


def section(y,k):
    label(L,y,k,12.3,530,BLUE,True)


def lineitem(y,k,t):
    label(L,y,k,11,112,BLUE,True,maxh=24)
    label(L+118,y,t,10.5,438,INK,maxh=49)


begin("烛图产品规划","",False)
box(0,0,W,14,BLUE)
label(L,54,"烛图    /    KLINEATLAS",13,col=BLUE,b=True)
label(340,55,"PRODUCT DESIGN     /     2026.12",10,258,DIM,True,"right")
label(L,133,"从自选到复盘",37,556,INK,True)
label(L,202,"产品设计与十二版需求规划",23,556,INK,True)
label(L,267,"先把每个人的自选分开，再让每条技术解读都能回到证据。",13,556,MUTED)
box(L,348,556,213,ICE,11)
for n in range(1,5):
    rule(354+39*n,62,516)
for i,v in enumerate([0,8,6,16,10,23,28,19,13,5,15,20,11,17,4,16,22,17,26,30,21,33,37,31,43,48,44,41,53,60,57,67,72]):
    a=67+15.3*i
    p=510-v*1.62
    dx=5+(i*7)%17
    tone="#E15957" if i%4 not in (1,2) else "#24A586"
    box(a+3.6,p-dx-7,1.1,dx+16,tone)
    box(a,p-dx,8,dx,tone)
label(62,530,"K 线设计元素    ·    非行情数据",8.4,col=DIM)
for j,(num,desc) in enumerate([("21","项现状核对"),("12","个交付版本"),("72","条可验收需求"),("14","个隔离场景")]):
    x=L+j*141
    label(x,600,num,25,115,BLUE,True)
    label(x,645,desc,10.5,116,MUTED)
rule(712)
label(L,732,"现有应用     v0.7.0-alpha.1         规划范围     v0.8 — v1.0",11,556,INK,True)
label(L,770,"适用于产品评审、设计核对与开发交接。每个版本的完整需求均可在仓库中单独编辑。",10.8,530,MUTED)
end()

begin("目录与交付顺序","01    /    产品路线")
head("交付顺序","点击任一行可跳到对应章节。内页左上角返回目录。各版本按依赖推进，未预设发布日期。")
for j,(name,pg) in enumerate([("01   现状与缺口",3),("02   角色与隔离",4),("03   界面示意",5),("04   隔离验收",6)]):
    x=L+j*140
    box(x,161,135,35,SKY,5)
    label(x+8,170,name,9.6,122,BLUE,True)
    link(x,161,135,35,pg)
for j,d in enumerate(data["releases"]):
    y=219+j*43
    if j in (0,3,6,9):
        box(L-5,y,3,34,TEAL if j%2 else BLUE)
    label(L+5,y+6,"v"+d["version"],11,54,BLUE,True)
    label(L+67,y+6,d["title"],10.8,195,INK,True,maxh=24)
    label(L+265,y+7,d["outcome"],9.6,252,MUTED,maxh=22)
    label(R-26,y+6,f"{7+j:02}",10,26,DIM,True,"right")
    rule(y+38)
    link(L,y,556,36,7+j)
box(L,758,556,66,ICE,6)
label(L+15,768,"接手顺序与交付约定    →    19",11,320,BLUE,True)
label(L+15,791,"P0 是该版本开放条件。推迟 P1 时需留下影响、原因及新的接收版本。",10,520,INK)
link(L,758,556,66,19)
end()

begin("现状与缺口","02    /    v0.7.0-alpha.1")
head("哪些已交付，哪些仍缺条件","按 21 项用户任务核对。已交付 7 项，有限 8 项，未交付 6 项。具体代码与测试依据见 BASELINE.md。")
notes=[
"内置 25 个永续，动态发现、目录筛选与代码校验。",
"数字货币、黄金和美股相关品种统一使用币安永续。",
"历史、盘口、聚合成交与图表已接入，长期质量待验证。",
"沪深分钟线、沪深港日周月与快照，没有逐笔保证。",
"本机同花顺和长桥适配器已接，真实权限仍待核对。",
"保留合约口径，不承诺全美股正股、黄金现货或全市场。",
"依来源开放最多 10 种视图。估算均价明确标识。",
"实心红柱、浅绿柱、十字线、大图和 2 / 4 / 6 屏。",
"需补多周期联动、历史翻页、个人画线和指标模板。",
"双拐点价带、收盘确认、回测失效与未收盘观察已分离。",
"按当前窗口重算，未保留事件版本和修订链。",
"只查当前序列，未实现整组自选扫描。",
"仅页面在线时工作，暂无关页后台任务和收件箱。",
"逐根回放、事件定位和本地导入最多 5,000 根已收盘柱。",
"缺当时版本、盲盘档案和个人研究笔记。",
"内置 29 项、最多增 50 个。缺个人分组、排序与同步。",
"站点访问要求无法代替应用内个人身份与设备会话。",
"缺角色、成员授权、私人资源隔离和审计。",
"旧浏览器记录无所有者，须由本人确认后导入。",
"单 HTML、14 文件静态包、本机只读服务及离线测试。",
"缺生产存储、恢复演练、用户注销与老设备长期指标。"]
for j,(r,desc) in enumerate(zip(data["baseline"],notes)):
    y=158+j*32
    status,name=r["state"].split(" · ")
    tone={"有限":"#97610B","已交付":TEAL,"未交付":DIM}[status]
    if j%2==0:
        box(L-5,y,566,31,ICE)
    label(L+3,y+7,r["id"],9.3,31,DIM)
    label(L+43,y+6,status,9.8,43,tone,True)
    label(L+96,y+6,name,10.1,128,INK,True,maxh=22)
    label(L+222,y+6,desc,9.6,334,MUTED,maxh=21)
end()

begin("角色与隔离","03    /    身份与授权")
head("能管理成员，不代表能查看其自选","先核对站点与身份，再核对动作、对象所有者和行情许可。表内权限全部为设计目标。")
matrix=[[x.strip() for x in s.strip("|").split("|")] for s in (ROOT/"ACCESS.md").read_text().splitlines()
        if s.startswith("| ") and s.count("|")==7]
assert len(matrix)==13
for j,row in enumerate(matrix):
    y=159+j*31
    if j==0 or j%2==0:
        box(L,y,556,31,SKY if j==0 else ICE)
    for n,(x,w) in enumerate(zip([48,202,246,300,432,490],[154,44,54,132,58,103])):
        t=row[n]
        label(x,y+7,t,9.15,w,BLUE if j==0 else (DIM if t=="—" else INK),
              n==0 or j==0,"left" if n==0 else "center",maxh=20)
section(582,"把规则放进一个真实的使用场景")
for i,(k,t) in enumerate([
("林安 · 成员","可用沪深和永续。将 603728 放入「机器人」，BTCUSDT 放入「合约」。"),
("顾宁 · 成员","仅有沪深权限。独立把 603728 放入「观察」。顾宁移除它，林安的自选仍然保留。"),
("周岚 · 管理员","能在委派范围内撤销普通成员权限，看不到两人的分组、价格提醒或复盘笔记。"),
("权限变化","撤权立即停止新数据下发，在线界面 5 秒内收起旧行情。本人可移除失权条目。重新授权后提醒需再次开启。")]):
    lineitem(624+53*i,k,t)
end()

begin("界面示意","04    /    交互规划")
head("同一台设备，两份私人自选","以下只示意信息结构与操作，不连接账户或行情。切换账户必须在绘制新内容前卸载上一人的全部视图。")
for j,(who,group,count) in enumerate([("林安","机器人",2),("顾宁","观察",1)]):
    x=42+j*286
    box(x,160,270,323,"#F1F5FC",12)
    box(x+7,167,256,309,WHITE,9)
    label(x+20,187,"自选",17,120,INK,True)
    label(x+139,193,who+"   ·   个人",10,107,BLUE,True,"right")
    box(x+19,231,232,31,ICE,6)
    label(x+28,238,"搜索名称或代码",10,155,DIM)
    label(x+213,235,"＋",14,26,BLUE,True,"center")
    label(x+19,279,"全部自选   "+str(count),10.5,96,BLUE,True)
    label(x+116,279,group,10.5,90,DIM)
    if not j:
        label(x+204,279,"合约",10.5,45,DIM)
    box(x+20,303,67,2,BLUE)
    rule(306,x+19,232)
    for k in range(count):
        y=322+59*k
        label(x+20,y,["鸣志电器","BTCUSDT 永续"][k],12,163,INK,True)
        label(x+20,y+21,["603728.SH    ·    沪深","币安    ·    USDT"][k],9.3,170,DIM)
        label(x+155,y+6,[group,"合约"][k],9.5,93,TEAL,True,"right")
        rule(y+46,x+20,232)
    if j:
        label(x+20,399,"＋   添加品种",10.6,178,BLUE,True)
section(511,"管理后台只显示授权范围")
box(L,548,556,183,ICE,8)
label(57,564,"成员与权限",13,170,INK,True)
label(348,566,"周岚    /    管理员视图",9.5,228,DIM,True,"right")
for i,row in enumerate([["成员","角色","市场范围","状态","操作"],["林安","普通成员","沪深、币安永续","已启用","调整权限"],["顾宁","普通成员","沪深","已启用","调整权限"]]):
    y=605+36*i
    for n,(x,v) in enumerate(zip([57,139,248,393,500],row)):
        label(x,y,v,10,139,DIM if not i else [INK,MUTED,MUTED,TEAL,BLUE][n],n==0 or n==4)
    rule(y+26,57,517)
label(L,757,"管理员可操作成员状态和可用市场。列表不提供自选数量、分组名称、目标价或进入成员个人页面的链接。",11,540,MUTED)
end()

begin("隔离验收","05    /    阻止发布的缺陷")
head("十四个隔离验收场景","使用两个站点、两名普通成员和管理、审计、站主身份。每一项均为待执行用例，任一串户都阻止发布。")
for j,r in enumerate(data["isolation"]):
    y=157+j*48.5
    label(L,y+4,r["id"],9.4,53,BLUE,True)
    label(L+62,y+2,r["scenario"],10.15,492,INK,True,maxh=20)
    label(L+62,y+20,r["expected"],9.6,494,MUTED,maxh=22)
    rule(y+42)
end()


def page_prd(k,d):
    name="v"+d["version"]+"    "+d["title"]
    begin(name,"PRD    /    %02d     ·     规划中"%k)
    label(L,74,name,20.5,556,INK,True,maxh=36)
    label(L,115,"依赖  "+d["dependencies"]+"      /      "+", ".join(d["baseline"])+"      /      "+d["flag"],9.6,555,BLUE,True,maxh=24)
    box(L,149,556,82,SKY,6)
    label(L+12,158,d["goal"],10.5,530,INK,True,maxh=35)
    label(L+12,192,d["flow"],9.6,530,MUTED,maxh=36)
    for x,t in [(L,"编号"),(113,"功能与实现规则"),(369,"对应验收")]:
        label(x,249,t,10,208,BLUE,True)
    rule(271)
    y=278
    for t in d["tasks"]:
        label(L,y,t["id"],10,68,INK,True,maxh=20)
        label(L,y+18,t["priority"],9,60,TEAL if t["priority"]=="P0" else DIM,True)
        label(113,y,t["title"],10.2,238,INK,True,maxh=18)
        h1=label(113,y+17,t["rule"],10,239,MUTED,gap=1.4)
        label(369,y,t["test_id"],9.5,210,BLUE,True,maxh=18)
        h2=label(369,y+17,t["expected"],10,229,INK,gap=1.4)
        y+=max(63,32+max(h1,h2))
        rule(y-6)
    y+=6
    for title,key in [("数据实现","design"),("异常边界","exceptions"),("上线回退","rollout"),("范围外","excludes")]:
        label(L,y,title,9.7,67,BLUE,True)
        h=label(113,y,d[key],9.8,482,MUTED,gap=1.2)
        y+=h+9
    if y>855:
        errors.append((page,"page content too tall",y))
    print(page, name,round(y))
    end()


for k,d in enumerate(data["releases"],1):
    page_prd(k,d)
begin("接手顺序与交付约定","06    /    HANDOFF")
head("下一位维护者从哪里开始","先看实际主分支与测试记录，再选择尚未验收的第一个 P0。规划号不能代替上线证据。")
section(163,"01    阅读顺序")
for i,(k,t) in enumerate([
    ("README","总体路线与边界。BASELINE 按 21 项任务列出现状、缺口与代码证据。"),
    ("ACCESS","角色矩阵、站点与所有权、按品种授权、撤权时序和 14 项隔离验证。"),
    ("UX / CONTRACTS","界面状态、数据模型和接口契约。重点核对归属、并发、幂等、失效与回滚。"),
    ("releases","每版单独一份 Markdown。backlog.json 包含 72 条需求与对应验收，可交给其他模型逐项读取。"),
    ("HANDOFF","接手任务、离线命令、模块地图、待决事项与交付记录模板。")]):
    lineitem(201+i*45,k,t)
section(445,"02    首次可试用版本")
for i,(k,t) in enumerate([
    ("v0.8","先做受邀登录，再验证设备会话和共用电脑换人。保留个人版的独立入口。"),
    ("v0.9","将角色、市场、精确品种和许可用途分开。管理员不能读取成员私人列表。"),
    ("v0.10","用两名成员关注同一只股票。各自分组、排序及移除，在不同设备上验收互不影响。")]):
    lineitem(485+48*i,k,t)
box(L,650,556,168,SKY,8)
label(L+16,666,"03    每次交接留下什么",12.5,510,BLUE,True)
label(L+16,699,"需求编号、实际提交、影响路径、可执行测试、验收证据、尚未测到的边界、迁移和回滚方式。发布前逐项核对权限与行情口径。",11,521,INK)
label(L+16,766,"打开 GitHub 规划目录    →    github.com/Dotds/KLineAtlas/tree/main/product",10.3,521,BLUE,True)
link(L+13,760,525,35,"https://github.com/Dotds/KLineAtlas/tree/main/product")
end()
doc.finish()
if errors:
    raise ValueError(errors)
