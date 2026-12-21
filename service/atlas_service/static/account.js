/* 账户版页面的最小脚本：退出时清空状态、通知其他标签页并丢弃过期响应。 */
(() => {
  "use strict";
  const meta = document.querySelector('meta[name="csrf-token"]');
  const csrf = meta ? meta.content : "";
  const secure = location.protocol === "https:" ? "; Secure" : "";
  const lockName =
    location.protocol === "https:" ? "__Host-atlas_lock" : "atlas_lock";
  let generation = 0;
  let leaving = false;
  const pending = new Set();
  const channel =
    "BroadcastChannel" in self ? new BroadcastChannel("atlas-account") : null;

  function blank(message) {
    document.title = "烛图";
    const main = document.createElement("main");
    main.textContent = message;
    document.body.replaceChildren(main);
  }

  function clearLocalState() {
    try {
      localStorage.clear();
      sessionStorage.clear();
    } catch (error) {
      /* 存储不可用时忽略 */
    }
  }

  function dropPending() {
    generation += 1;
    pending.forEach((controller) => controller.abort());
    pending.clear();
  }

  function leave(message, notify = true) {
    leaving = true;
    window.dispatchEvent(new Event("atlas-lock"));
    dropPending();
    blank(message);
    clearLocalState();
    // 只由发起方广播；收到通知的标签页不再回播，避免互相触发。
    if (notify && channel) channel.postMessage({ type: "logout" });
  }

  // 退出意图先写进 Cookie。即使请求失败（离线、被拒），下次能连上服务器时
  // 服务器也会直接撤销会话：刷新、开新标签页都看不到上一位使用者的内容。
  function markLogout() {
    document.cookie = lockName + "=1; path=/; SameSite=Lax" + secure;
  }

  function clearLogout() {
    document.cookie = lockName + "=; path=/; max-age=0; SameSite=Lax" + secure;
  }

  async function logout(scope) {
    leaving = true;
    leave("正在退出…");
    markLogout();
    let target = "/login?logged_out=1";
    try {
      const response = await fetch("/api/v1/logout", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "X-CSRF-Token": csrf, "Content-Type": "application/json" },
        body: JSON.stringify({ scope }),
      });
      if (response.status === 204) {
        clearLogout();
      } else if (response.status === 401) {
        const data = await response.json().catch(() => ({}));
        if (data.code === "step_up_required") {
          target = "/login?logged_out=1&all=1";
        } else {
          clearLogout();
        }
      }
    } catch (error) {
      /* 离线：保留标记，联网后由服务器撤销 */
    }
    location.replace(target);
  }

  const sameAccount = () =>
    !csrf ||
    document.cookie
      .split("; ")
      .includes((secure ? "__Host-atlas_csrf=" : "atlas_csrf=") + csrf);
  function checkIdentity() {
    if (leaving || !sameAccount()) {
      if (!leaving) {
        leave("身份已更改", false);
        location.replace("/login");
      }
      throw new DOMException("stale identity", "AbortError");
    }
  }
  async function api(method, url, body, extra) {
    checkIdentity();
    const mine = generation;
    const controller = new AbortController();
    pending.add(controller);
    try {
      const response = await fetch(url, {
        method,
        credentials: "same-origin",
        cache: "no-store",
        redirect: "manual",
        headers: Object.assign(
          { "X-CSRF-Token": csrf },
          body === undefined ? {} : { "Content-Type": "application/json" },
          extra || {},
        ),
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
      // 退出或换人之后到达的旧响应一律丢弃。
      checkIdentity();
      if (mine !== generation)
        throw new DOMException("stale response", "AbortError");
      if (response.status === 401) {
        const data = await response
          .clone()
          .json()
          .catch(() => ({}));
        if (
          data.code === "step_up_required" &&
          data.details &&
          data.details.reauth_url
        ) {
          leave("需要再次确认身份…");
          location.assign(data.details.reauth_url);
          throw new DOMException("step-up required", "AbortError");
        }
        leave("正在返回登录页…");
        location.replace(
          data.code === "logged_out"
            ? "/login?logged_out=1"
            : "/login?reason=session_locked",
        );
        throw new DOMException("unauthenticated", "AbortError");
      }
      return response;
    } finally {
      pending.delete(controller);
    }
  }

  document.querySelectorAll("form[data-logout]").forEach((form) => {
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      logout(form.dataset.logout);
    });
  });

  const withdraw = document.querySelector("#withdraw");
  if (withdraw)
    withdraw.onclick = async () => {
      const r = await api("POST", "/api/v1/me/withdraw", {
        action: "withdraw",
      });
      if (r.ok) location.replace("/login");
      else withdraw.textContent = (await r.json()).message;
    };
  if (csrf && !withdraw) {
    let last = Date.now(),
      touched = last,
      checking = false;
    const matches = () =>
      document.cookie
        .split("; ")
        .some(
          (pair) =>
            pair === (secure ? "__Host-atlas_csrf=" : "atlas_csrf=") + csrf,
        );
    const lock = () => {
      if (leaving) return;
      leave("正在核对身份…", false);
      location.replace("/login?reason=session_locked");
    };
    async function verify() {
      if (leaving || checking) return;
      if (!matches() || Date.now() - last >= 1800000) return lock();
      checking = true;
      try {
        const r = await api("GET", "/api/v1/me");
        if (!r.ok || !matches()) return lock();
        if (!document.hidden && !leaving) document.body.hidden = false;
      } catch {
        lock();
      } finally {
        checking = false;
      }
    }
    for (const type of ["pointerdown", "keydown", "wheel"])
      addEventListener(
        type,
        (event) => {
          if (!event.isTrusted || leaving || document.hidden) return;
          if (Date.now() - last >= 1800000 || !matches()) return lock();
          last = Date.now();
          if (last - touched > 15000) {
            touched = last;
            api("POST", "/api/v1/me/touch", {}).catch(lock);
          }
        },
        { passive: true },
      );
    document.addEventListener("visibilitychange", () => {
      document.body.hidden = true;
      if (!document.hidden) verify();
    });
    window.addEventListener("pagehide", () => {
      document.body.hidden = true;
    });
    setInterval(() => {
      if (!document.hidden) verify();
    }, 4000);
    window.atlasApi = api;
  }

  const toggle = document.getElementById("pref-toggle");
  if (toggle) {
    toggle.addEventListener("click", async () => {
      const label = document.getElementById("pref-value");
      const holder = document.getElementById("pref");
      const next = label.textContent !== "红跌绿涨";
      toggle.disabled = true;
      try {
        const response = await api(
          "PATCH",
          "/api/v1/me/preferences",
          { reverse_colors: next },
          { "If-Match": '"' + holder.dataset.revision + '"' },
        );
        if (response.status === 412) {
          const current = await api("GET", "/api/v1/me/preferences");
          const data = await current.json();
          label.textContent = data.reverse_colors ? "红跌绿涨" : "红涨绿跌";
          holder.dataset.revision = String(data.revision);
        } else if (response.ok) {
          const data = await response.json();
          label.textContent = data.reverse_colors ? "红跌绿涨" : "红涨绿跌";
          holder.dataset.revision = String(data.revision);
        }
      } catch (error) {
        /* 已由 api 处理 */
      }
      toggle.disabled = false;
    });
  }

  if (channel) {
    channel.addEventListener("message", (event) => {
      // 本标签页正在退出时不再响应外来通知，避免在请求完成前被导航走。
      if (event.data && event.data.type === "logout" && !leaving) {
        leave("其他标签页已退出，正在返回登录页…", false);
        location.replace("/login?logged_out=1");
      }
    });
  }

  // 浏览器后退恢复的旧页面不直接显示，重新核对身份。
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) {
      leave("正在核对身份…", false);
      location.replace("/login");
    }
  });
})();
