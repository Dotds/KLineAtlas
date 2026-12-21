"""服务端渲染的最小页面。只展示当前身份本人的信息。"""
from __future__ import annotations

from html import escape

ROLES = {"owner": "站主", "admin": "管理员", "member": "成员", "auditor": "审计员"}

STYLE = """
*{box-sizing:border-box}
body{margin:0;color:#17263d;background:#f4f6f9;font:14px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC","Noto Sans CJK SC","Microsoft YaHei",sans-serif}
main{max-width:720px;margin:0 auto;padding:32px 20px}
h1{font-size:20px;margin:0 0 4px}
h2{font-size:16px;margin:24px 0 8px}
p{margin:8px 0}
.card{background:#fff;border:1px solid #e3e7ed;border-radius:10px;padding:20px;margin-top:16px}
.muted{color:#67768a;font-size:12px}
button,.button{font:inherit;color:#fff;background:#3358d8;border:0;border-radius:8px;padding:9px 16px;min-height:44px;cursor:pointer}
button.secondary{background:#fff;color:#3358d8;border:1px solid #3358d8}
button:focus-visible,a:focus-visible{outline:2px solid #8aabfd;outline-offset:2px}
a{color:#3358d8}
form{display:inline-block;margin:0 8px 8px 0}
table{width:100%;border-collapse:collapse}
th,td{text-align:left;padding:10px 8px;border-bottom:1px solid #e3e7ed;vertical-align:top}
.row{display:flex;gap:12px;align-items:center;flex-wrap:wrap}
.tag{display:inline-block;font-size:12px;color:#3358d8;background:#eff3ff;border-radius:6px;padding:1px 8px}
"""


def _layout(title: str, body: str, csrf: str | None = None) -> str:
    meta = f'<meta name="csrf-token" content="{escape(csrf or "")}">' if csrf else ""
    return (
        '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">'
        f"<title>{escape(title)} · 烛图</title>{meta}<style>{STYLE}</style></head>"
        f'<body><main>{body}</main><script src="/static/account.js" defer></script></body></html>'
    )


def login_page(site_name: str, message: str | None, return_to: str) -> str:
    note = f"<p>{escape(message)}</p>" if message else ""
    body = (
        f"<h1>登录 {escape(site_name)}</h1>"
        '<p class="muted">请确认要登录的身份。登录后只会看到你自己的记录。</p>'
        f'<div class="card">{note}'
        '<form method="post" action="/auth/begin">'
        f'<input type="hidden" name="return_to" value="{escape(return_to)}">'
        '<button type="submit">继续</button></form></div>'
    )
    return _layout("登录", body)


def join_page(site_name: str, masked_email: str, return_to: str) -> str:
    body = (
        f"<h1>加入 {escape(site_name)}</h1>"
        '<p class="muted">邀请只对下面这个已验证的地址有效。</p>'
        '<div class="card">'
        f"<p>受邀地址：<b>{escape(masked_email)}</b></p>"
        '<form method="post" action="/auth/begin">'
        f'<input type="hidden" name="return_to" value="{escape(return_to)}">'
        '<button type="submit">以该身份继续</button></form></div>'
    )
    return _layout("加入站点", body)


def step_up_page(site_name: str, return_to: str) -> str:
    body = (
        f"<h1>再次确认身份 · {escape(site_name)}</h1>"
        '<p class="muted">这项操作会撤销其他设备上的登录，需要重新确认身份。</p>'
        '<div class="card"><form method="post" action="/auth/begin">'
        '<input type="hidden" name="step_up" value="1">'
        f'<input type="hidden" name="return_to" value="{escape(return_to)}">'
        '<button type="submit">继续</button></form></div>'
    )
    return _layout("再次确认身份", body)


def error_page(site_name: str, message: str) -> str:
    body = (
        f"<h1>{escape(site_name)}</h1>"
        f'<div class="card"><p>{escape(message)}</p><p><a href="/login">返回登录</a></p></div>'
    )
    return _layout("无法继续", body)


def logout_pending_page(site_name: str, *, csrf: str, step_up_fresh: bool) -> str:
    """退出没有完成时的遮挡页。不展示上一位使用者的任何内容。"""
    token = f'<input type="hidden" name="csrf_token" value="{escape(csrf)}">'
    everything = ""
    if step_up_fresh:
        everything = (
            '<form method="post" action="/api/v1/logout">' + token +
            '<input type="hidden" name="scope" value="all">'
            '<button type="submit" class="secondary">退出全部设备</button></form>')
    body = (
        f"<h1>退出尚未完成 · {escape(site_name)}</h1>"
        '<div class="card" data-logout-pending="1"><p>服务器没有确认上一次退出，这台设备仍保留上一位使用者的登录。'
        '在完成退出之前，不展示任何个人内容。</p>'
        '<form method="post" action="/api/v1/logout">' + token +
        '<input type="hidden" name="scope" value="current">'
        '<button type="submit">重试退出本设备</button></form>'
        + everything +
        '<p><a href="/auth/step-up?return_to=/login%3Flogged_out%3D1">再次确认身份后退出全部设备</a></p></div>')
    return _layout("退出尚未完成", body, csrf)


def home_page(site_name: str, *, display_name: str, masked_email: str, role: str,
              reverse_colors: bool, revision: int, csrf: str) -> str:
    body = (
        f"<h1>烛图 · {escape(site_name)}</h1>"
        '<p class="muted">这是你的个人首页，目前还没有自选。</p>'
        '<div class="card">'
        f"<p><b>{escape(display_name)}</b> <span class=\"tag\">{escape(ROLES.get(role, role))}</span></p>"
        f'<p class="muted">{escape(masked_email)}</p>'
        '<h2>显示偏好</h2>'
        f'<p id="pref" data-revision="{revision}">'
        f'涨跌配色：<b id="pref-value">{"红跌绿涨" if reverse_colors else "红涨绿跌"}</b> '
        '<button type="button" class="secondary" id="pref-toggle">切换</button></p>'
        '<h2>账号</h2>'
        '<p><a href="/sessions">设备与会话</a></p>'
        '<form method="post" action="/api/v1/logout" data-logout="current">'
        f'<input type="hidden" name="csrf_token" value="{escape(csrf)}">'
        '<input type="hidden" name="scope" value="current">'
        '<button type="submit">退出本设备</button></form>'
        '<form method="post" action="/api/v1/logout" data-logout="all">'
        f'<input type="hidden" name="csrf_token" value="{escape(csrf)}">'
        '<input type="hidden" name="scope" value="all">'
        '<button type="submit" class="secondary">退出全部设备</button></form>'
        "</div>"
    )
    return _layout("个人首页", body, csrf)


def sessions_page(site_name: str, *, csrf: str, rows: list[dict], step_up_fresh: bool) -> str:
    items = []
    for row in rows:
        marks = []
        if row["current"]:
            marks.append('<span class="tag">当前设备</span>')
        if row["locked"]:
            marks.append('<span class="tag">已锁定</span>')
        action = ""
        if not row["current"]:
            action = (
                '<form method="post" action="/sessions/' + escape(row["id"]) + '/revoke">'
                f'<input type="hidden" name="csrf_token" value="{escape(csrf)}">'
                '<button type="submit" class="secondary">撤销</button></form>'
            )
        items.append(
            "<tr><td>" + escape(row["browser"]) + " " + " ".join(marks) + "</td>"
            f'<td class="muted">最近活动 {escape(row["last_active"])}</td><td>{action}</td></tr>'
        )
    hint = "" if step_up_fresh else '<p class="muted">撤销其他设备需要先再次确认身份。</p>'
    body = (
        f"<h1>设备与会话 · {escape(site_name)}</h1>"
        '<div class="card"><table><thead><tr><th>设备</th><th>活动</th><th></th></tr></thead>'
        f'<tbody>{"".join(items)}</tbody></table>{hint}'
        '<p><a href="/">返回首页</a></p></div>'
    )
    return _layout("设备与会话", body, csrf)
