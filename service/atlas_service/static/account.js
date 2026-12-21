/* 账户版页面的最小脚本：退出时清空状态、通知其他标签页并丢弃过期响应。 */
(() => {
  'use strict';
  const meta = document.querySelector('meta[name="csrf-token"]');
  const csrf = meta ? meta.content : '';
  let generation = 0;
  let leaving = false;
  let lastScope = 'current';
  const pending = new Set();
  const channel = 'BroadcastChannel' in self ? new BroadcastChannel('atlas-account') : null;

  function blank(message) {
    document.title = '烛图';
    const main = document.createElement('main');
    main.textContent = message;
    document.body.replaceChildren(main);
  }

  function clearLocalState() {
    try { localStorage.clear(); sessionStorage.clear(); } catch (error) { /* 存储不可用时忽略 */ }
  }

  function dropPending() {
    generation += 1;
    pending.forEach((controller) => controller.abort());
    pending.clear();
  }

  function leave(message, notify = true) {
    dropPending();
    blank(message);
    clearLocalState();
    // 只由发起方广播；收到通知的标签页不再回播，避免互相触发。
    if (notify && channel) channel.postMessage({type: 'logout'});
  }

  // 退出没有完成时保持遮挡：只留重试入口，不回到会显示上一位使用者内容的页面。
  function showRetry(message, reauthUrl) {
    const main = document.createElement('main');
    const note = document.createElement('p');
    note.textContent = message;
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = '重试退出';
    retry.addEventListener('click', () => logout(lastScope));
    main.append(note, retry);
    if (reauthUrl) {
      const link = document.createElement('a');
      link.href = reauthUrl;
      link.textContent = '再次确认身份';
      main.append(link);
    }
    document.title = '退出尚未完成 · 烛图';
    document.body.replaceChildren(main);
  }

  async function logout(scope) {
    lastScope = scope;
    leaving = true;
    leave('正在退出…');
    let confirmed = false;
    let reauth = null;
    try {
      const response = await fetch('/api/v1/logout', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: {'X-CSRF-Token': csrf, 'Content-Type': 'application/json'},
        body: JSON.stringify({scope}),
      });
      if (response.status === 204) {
        confirmed = true;
      } else if (response.status === 401) {
        const data = await response.json().catch(() => ({}));
        if (data.code === 'step_up_required') {
          reauth = (data.details && data.details.reauth_url) || '/auth/step-up?return_to=/sessions';
        } else {
          confirmed = true; // 会话已失效，等同于已退出
        }
      }
    } catch (error) { /* 离线：保持遮挡，等联网后重试 */ }
    if (confirmed) {
      location.replace('/login?logged_out=1');
      return;
    }
    showRetry(reauth ? '退出全部设备需要再次确认身份。' : '退出尚未完成：服务器没有确认。请联网后重试。', reauth);
  }

  async function api(method, url, body, extra) {
    const mine = generation;
    const controller = new AbortController();
    pending.add(controller);
    try {
      const response = await fetch(url, {
        method,
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'manual',
        headers: Object.assign(
          {'X-CSRF-Token': csrf},
          body === undefined ? {} : {'Content-Type': 'application/json'},
          extra || {}),
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
      // 退出或换人之后到达的旧响应一律丢弃。
      if (mine !== generation) throw new DOMException('stale response', 'AbortError');
      if (response.status === 401) {
        const data = await response.clone().json().catch(() => ({}));
        if (data.code === 'step_up_required' && data.details && data.details.reauth_url) {
          leave('需要再次确认身份…');
          location.assign(data.details.reauth_url);
          throw new DOMException('step-up required', 'AbortError');
        }
        leave('会话已失效，正在返回登录页…');
        location.replace('/login?reason=session_locked');
        throw new DOMException('unauthenticated', 'AbortError');
      }
      return response;
    } finally {
      pending.delete(controller);
    }
  }

  document.querySelectorAll('form[data-logout]').forEach((form) => {
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      logout(form.dataset.logout);
    });
  });

  const toggle = document.getElementById('pref-toggle');
  if (toggle) {
    toggle.addEventListener('click', async () => {
      const label = document.getElementById('pref-value');
      const holder = document.getElementById('pref');
      const next = label.textContent !== '红跌绿涨';
      toggle.disabled = true;
      try {
        const response = await api('PATCH', '/api/v1/me/preferences',
          {reverse_colors: next}, {'If-Match': '"' + holder.dataset.revision + '"'});
        if (response.status === 412) {
          const current = await api('GET', '/api/v1/me/preferences');
          const data = await current.json();
          label.textContent = data.reverse_colors ? '红跌绿涨' : '红涨绿跌';
          holder.dataset.revision = String(data.revision);
        } else if (response.ok) {
          const data = await response.json();
          label.textContent = data.reverse_colors ? '红跌绿涨' : '红涨绿跌';
          holder.dataset.revision = String(data.revision);
        }
      } catch (error) { /* 已由 api 处理 */ }
      toggle.disabled = false;
    });
  }

  if (channel) {
    channel.addEventListener('message', (event) => {
      // 本标签页正在退出时不再响应外来通知，避免在请求完成前被导航走。
      if (event.data && event.data.type === 'logout' && !leaving) {
        leave('其他标签页已退出，正在返回登录页…', false);
        location.replace('/login?logged_out=1');
      }
    });
  }

  // 遮挡页稍后重新核对一次：发起退出的标签页可能刚完成，会话已失效就回到登录页。
  if (document.querySelector('[data-logout-pending]')) {
    setTimeout(async () => {
      try {
        const response = await fetch('/api/v1/me', {credentials: 'same-origin', cache: 'no-store'});
        if (response.status === 401) location.replace('/login?logged_out=1');
      } catch (error) { /* 离线时保持遮挡 */ }
    }, 1200);
  }

  // 浏览器后退恢复的旧页面不直接显示，重新核对身份。
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      leave('正在核对身份…', false);
      location.replace('/login');
    }
  });
})();
