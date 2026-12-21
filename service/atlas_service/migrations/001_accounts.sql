-- v0.8 · R08-1、R08-2 · 站点、身份、成员、邀请与会话。
-- 由 atlas_owner 执行。应用只使用 atlas_app：不拥有任何表，没有绕过行级安全的权限。
-- 私人表统一要求 site_id + owner_id，读取与写入都按事务上下文检查。

CREATE SCHEMA IF NOT EXISTS atlas;
REVOKE ALL ON SCHEMA atlas FROM PUBLIC;
GRANT USAGE ON SCHEMA atlas TO atlas_app;

-- 当前请求的可信上下文。连接池按事务设置，事务结束即失效；缺失时一律拒绝。
CREATE FUNCTION atlas.current_site() RETURNS uuid
  LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.site_id', true), '')::uuid $$;
CREATE FUNCTION atlas.current_user_id() RETURNS uuid
  LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;
CREATE FUNCTION atlas.current_token_hash() RETURNS text
  LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.session_token_hash', true), '') $$;
CREATE FUNCTION atlas.current_auth_state() RETURNS text
  LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.auth_state', true), '') $$;

CREATE TABLE atlas.sites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 邮箱和显示名只用于展示，不作为关联依据；身份由签发方与主体唯一确定。
CREATE TABLE atlas.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 120),
  email text NOT NULL CHECK (char_length(email) BETWEEN 3 AND 254),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE atlas.identities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES atlas.users(id) ON DELETE CASCADE,
  issuer text NOT NULL CHECK (char_length(issuer) BETWEEN 1 AND 500),
  subject text NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 255),
  email text NOT NULL,
  email_verified boolean NOT NULL,
  verified_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (issuer, subject)
);

CREATE TABLE atlas.memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES atlas.sites(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES atlas.users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('member', 'admin', 'auditor', 'owner')),
  status text NOT NULL CHECK (status IN ('active', 'suspended')),
  authz_version integer NOT NULL DEFAULT 1 CHECK (authz_version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (site_id, user_id),
  UNIQUE (site_id, id),
  UNIQUE (site_id, user_id, id)
);

-- 每站至多一位站主，交接时在事务内互换角色。
CREATE UNIQUE INDEX memberships_one_owner ON atlas.memberships (site_id) WHERE role = 'owner';

-- 邀请一次性，绑定站点与受邀地址；重发时在同一事务内作废旧邀请。
CREATE TABLE atlas.invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES atlas.sites(id) ON DELETE CASCADE,
  invited_email text NOT NULL CHECK (char_length(invited_email) BETWEEN 3 AND 254),
  role text NOT NULL CHECK (role IN ('member', 'admin', 'owner')),
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  invited_by uuid,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  consumed_by uuid REFERENCES atlas.users(id),
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > created_at),
  CHECK ((consumed_at IS NULL) = (consumed_by IS NULL)),
  FOREIGN KEY (site_id, invited_by) REFERENCES atlas.memberships (site_id, id)
);

CREATE UNIQUE INDEX invitations_one_open ON atlas.invitations (site_id, invited_email)
  WHERE consumed_at IS NULL AND revoked_at IS NULL;
CREATE UNIQUE INDEX invitations_one_open_owner ON atlas.invitations (site_id)
  WHERE role = 'owner' AND consumed_at IS NULL AND revoked_at IS NULL;

-- 只保存令牌摘要。会话引用不写入日志，浏览器类别只保留大类。
CREATE TABLE atlas.sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL,
  user_id uuid NOT NULL,
  membership_id uuid NOT NULL,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  csrf_token text NOT NULL CHECK (char_length(csrf_token) BETWEEN 32 AND 200),
  browser text NOT NULL CHECK (char_length(browser) BETWEEN 1 AND 80),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_active_at timestamptz NOT NULL DEFAULT now(),
  last_auth_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  CHECK (expires_at > created_at),
  FOREIGN KEY (site_id, user_id, membership_id) REFERENCES atlas.memberships (site_id, user_id, id)
);

CREATE INDEX sessions_owner ON atlas.sessions (site_id, user_id) WHERE revoked_at IS NULL;

-- 授权码流程的短时事务：state、nonce 与 PKCE 校验值只保存在服务端。
CREATE TABLE atlas.auth_requests (
  id text PRIMARY KEY CHECK (id ~ '^[0-9a-f]{64}$'),
  site_id uuid NOT NULL REFERENCES atlas.sites(id) ON DELETE CASCADE,
  invite_id uuid REFERENCES atlas.invitations(id),
  purpose text NOT NULL CHECK (purpose IN ('login', 'join', 'step_up')),
  nonce text NOT NULL,
  code_verifier text NOT NULL,
  return_to text NOT NULL,
  browser text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  CHECK (expires_at > created_at)
);

CREATE INDEX auth_requests_expiry ON atlas.auth_requests (expires_at) WHERE consumed_at IS NULL;

-- 第一个隔离对象：仅涨跌配色偏好。
CREATE TABLE atlas.preferences (
  site_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  id text NOT NULL DEFAULT 'main' CHECK (id = 'main'),
  revision integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
  reverse_colors boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (site_id, owner_id, id),
  FOREIGN KEY (site_id, owner_id) REFERENCES atlas.memberships (site_id, user_id) ON DELETE CASCADE
);

-- 行级安全：读取与写入都覆盖，缺失上下文时拒绝。
ALTER TABLE atlas.sites ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas.sites FORCE ROW LEVEL SECURITY;
CREATE POLICY sites_select ON atlas.sites FOR SELECT TO atlas_app
  USING (id = atlas.current_site());

ALTER TABLE atlas.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas.users FORCE ROW LEVEL SECURITY;
CREATE POLICY users_select ON atlas.users FOR SELECT TO atlas_app
  USING (id = atlas.current_user_id());

ALTER TABLE atlas.identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas.identities FORCE ROW LEVEL SECURITY;
CREATE POLICY identities_select ON atlas.identities FOR SELECT TO atlas_app
  USING (user_id = atlas.current_user_id());

ALTER TABLE atlas.memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas.memberships FORCE ROW LEVEL SECURITY;
CREATE POLICY memberships_select ON atlas.memberships FOR SELECT TO atlas_app
  USING (site_id = atlas.current_site() AND user_id = atlas.current_user_id());

ALTER TABLE atlas.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas.sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY sessions_select ON atlas.sessions FOR SELECT TO atlas_app
  USING ((site_id = atlas.current_site() AND user_id = atlas.current_user_id())
         OR token_hash = atlas.current_token_hash());
CREATE POLICY sessions_update ON atlas.sessions FOR UPDATE TO atlas_app
  USING (site_id = atlas.current_site() AND user_id = atlas.current_user_id())
  WITH CHECK (site_id = atlas.current_site() AND user_id = atlas.current_user_id());

ALTER TABLE atlas.auth_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas.auth_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY auth_requests_insert ON atlas.auth_requests FOR INSERT TO atlas_app
  WITH CHECK (site_id = atlas.current_site());
CREATE POLICY auth_requests_select ON atlas.auth_requests FOR SELECT TO atlas_app
  USING (id = atlas.current_auth_state());
CREATE POLICY auth_requests_update ON atlas.auth_requests FOR UPDATE TO atlas_app
  USING (id = atlas.current_auth_state())
  WITH CHECK (id = atlas.current_auth_state());

ALTER TABLE atlas.preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas.preferences FORCE ROW LEVEL SECURITY;
CREATE POLICY preferences_select ON atlas.preferences FOR SELECT TO atlas_app
  USING (site_id = atlas.current_site() AND owner_id = atlas.current_user_id());
CREATE POLICY preferences_insert ON atlas.preferences FOR INSERT TO atlas_app
  WITH CHECK (site_id = atlas.current_site() AND owner_id = atlas.current_user_id());
CREATE POLICY preferences_update ON atlas.preferences FOR UPDATE TO atlas_app
  USING (site_id = atlas.current_site() AND owner_id = atlas.current_user_id())
  WITH CHECK (site_id = atlas.current_site() AND owner_id = atlas.current_user_id());
CREATE POLICY preferences_delete ON atlas.preferences FOR DELETE TO atlas_app
  USING (site_id = atlas.current_site() AND owner_id = atlas.current_user_id());

-- 邀请与迁移记录不向应用开放。
ALTER TABLE atlas.invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas.invitations FORCE ROW LEVEL SECURITY;

GRANT SELECT ON atlas.sites, atlas.users, atlas.identities, atlas.memberships TO atlas_app;
GRANT SELECT, UPDATE ON atlas.sessions TO atlas_app;
GRANT SELECT, INSERT, UPDATE ON atlas.auth_requests TO atlas_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON atlas.preferences TO atlas_app;

-- 部署配置里的站点标识解析为站点。
CREATE FUNCTION atlas.site_by_slug(p_slug text)
RETURNS TABLE (site_id uuid, slug text, name text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, atlas AS $$
  SELECT s.id, s.slug, s.name FROM atlas.sites s WHERE s.slug = p_slug;
$$;

-- 受邀加入前的核对：只返回站点、遮盖前的受邀地址与状态。
CREATE FUNCTION atlas.auth_invite_lookup(p_token_hash text)
RETURNS TABLE (invite_id uuid, site_id uuid, site_name text, invited_email text, role text, state text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, atlas AS $$
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RETURN QUERY SELECT NULL::uuid, NULL::uuid, NULL::text, NULL::text, NULL::text, 'unknown'::text;
    RETURN;
  END IF;
  RETURN QUERY
  SELECT i.id, i.site_id, s.name, i.invited_email, i.role,
         CASE WHEN i.revoked_at IS NOT NULL THEN 'revoked'
              WHEN i.consumed_at IS NOT NULL THEN 'consumed'
              WHEN i.expires_at <= now() THEN 'expired'
              ELSE 'ok' END
  FROM atlas.invitations i
  JOIN atlas.sites s ON s.id = i.site_id
  WHERE i.token_hash = p_token_hash;
  IF NOT FOUND THEN
    RETURN QUERY SELECT NULL::uuid, NULL::uuid, NULL::text, NULL::text, NULL::text, 'unknown'::text;
  END IF;
END;
$$;

-- 身份提供方完成认证后的唯一写入入口：邀请核对、身份绑定、成员建立与会话签发在同一事务内完成。
-- 调用方必须先校验 ID 令牌的签发方、受众、有效期、nonce 与签名。
CREATE FUNCTION atlas.auth_complete_login(
  p_site_id uuid, p_invite_id uuid, p_issuer text, p_subject text,
  p_email text, p_email_verified boolean, p_display_name text, p_browser text,
  p_token_hash text, p_csrf_token text, p_max_seconds integer)
RETURNS TABLE (outcome text, user_id uuid, membership_id uuid, role text, authz_version integer, session_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, atlas AS $$
DECLARE
  v_inv atlas.invitations%ROWTYPE;
  v_m atlas.memberships%ROWTYPE;
  v_user uuid;
  v_session uuid;
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_name text := left(btrim(coalesce(p_display_name, '')), 120);
BEGIN
  IF p_site_id IS NULL OR coalesce(btrim(p_issuer), '') = '' OR coalesce(btrim(p_subject), '') = ''
     OR v_email = '' OR p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$'
     OR p_csrf_token IS NULL OR char_length(p_csrf_token) NOT BETWEEN 32 AND 200
     OR p_max_seconds IS NULL OR p_max_seconds <= 0 OR p_max_seconds > 86400
     OR coalesce(btrim(p_browser), '') = '' THEN
    RETURN QUERY SELECT 'invalid'::text, NULL::uuid, NULL::uuid, NULL::text, NULL::integer, NULL::uuid;
    RETURN;
  END IF;
  IF p_email_verified IS DISTINCT FROM true THEN
    RETURN QUERY SELECT 'identity_unverified'::text, NULL::uuid, NULL::uuid, NULL::text, NULL::integer, NULL::uuid;
    RETURN;
  END IF;
  IF v_name = '' THEN
    v_name := left(split_part(v_email, '@', 1), 120);
  END IF;

  IF p_invite_id IS NULL THEN
    -- 再次登录：只认签发方与主体的组合，没有本站成员记录就拒绝。
    SELECT i.user_id INTO v_user FROM atlas.identities i WHERE i.issuer = p_issuer AND i.subject = p_subject;
    IF NOT FOUND THEN
      RETURN QUERY SELECT 'no_membership'::text, NULL::uuid, NULL::uuid, NULL::text, NULL::integer, NULL::uuid;
      RETURN;
    END IF;
    SELECT m.* INTO v_m FROM atlas.memberships m WHERE m.site_id = p_site_id AND m.user_id = v_user;
    IF NOT FOUND THEN
      RETURN QUERY SELECT 'no_membership'::text, NULL::uuid, NULL::uuid, NULL::text, NULL::integer, NULL::uuid;
      RETURN;
    ELSIF v_m.status <> 'active' THEN
      RETURN QUERY SELECT 'membership_suspended'::text, NULL::uuid, NULL::uuid, NULL::text, NULL::integer, NULL::uuid;
      RETURN;
    END IF;
    UPDATE atlas.identities SET email = v_email, email_verified = true, verified_at = now()
      WHERE issuer = p_issuer AND subject = p_subject;
    UPDATE atlas.users SET email = v_email, display_name = v_name, updated_at = now()
      WHERE id = v_user AND (email <> v_email OR display_name <> v_name);
  ELSE
    SELECT i.* INTO v_inv FROM atlas.invitations i
      WHERE i.id = p_invite_id AND i.site_id = p_site_id FOR UPDATE;
    IF NOT FOUND THEN
      RETURN QUERY SELECT 'invite_invalid'::text, NULL::uuid, NULL::uuid, NULL::text, NULL::integer, NULL::uuid;
      RETURN;
    END IF;
    IF v_inv.revoked_at IS NOT NULL THEN
      RETURN QUERY SELECT 'invite_revoked'::text, NULL::uuid, NULL::uuid, NULL::text, NULL::integer, NULL::uuid;
      RETURN;
    END IF;
    IF v_inv.consumed_at IS NOT NULL THEN
      -- 重复回调只为同一身份放行，不再新增成员。
      SELECT i.user_id INTO v_user FROM atlas.identities i WHERE i.issuer = p_issuer AND i.subject = p_subject;
      IF NOT FOUND OR v_user <> v_inv.consumed_by THEN
        RETURN QUERY SELECT 'invite_consumed'::text, NULL::uuid, NULL::uuid, NULL::text, NULL::integer, NULL::uuid;
        RETURN;
      END IF;
    ELSIF v_inv.expires_at <= now() THEN
      RETURN QUERY SELECT 'invite_expired'::text, NULL::uuid, NULL::uuid, NULL::text, NULL::integer, NULL::uuid;
      RETURN;
    ELSIF v_inv.invited_email <> v_email THEN
      RETURN QUERY SELECT 'invite_identity_mismatch'::text, NULL::uuid, NULL::uuid, NULL::text, NULL::integer, NULL::uuid;
      RETURN;
    END IF;

    SELECT i.user_id INTO v_user FROM atlas.identities i WHERE i.issuer = p_issuer AND i.subject = p_subject;
    IF NOT FOUND THEN
      BEGIN
        INSERT INTO atlas.users (display_name, email) VALUES (v_name, v_email) RETURNING id INTO v_user;
        INSERT INTO atlas.identities (user_id, issuer, subject, email, email_verified)
          VALUES (v_user, p_issuer, p_subject, v_email, true);
      EXCEPTION WHEN unique_violation THEN
        SELECT i.user_id INTO v_user FROM atlas.identities i WHERE i.issuer = p_issuer AND i.subject = p_subject;
        IF NOT FOUND THEN
          RAISE;
        END IF;
      END;
    END IF;
    UPDATE atlas.identities SET email = v_email, email_verified = true, verified_at = now()
      WHERE issuer = p_issuer AND subject = p_subject;
    UPDATE atlas.users SET email = v_email, display_name = v_name, updated_at = now()
      WHERE id = v_user AND (email <> v_email OR display_name <> v_name);

    SELECT m.* INTO v_m FROM atlas.memberships m WHERE m.site_id = p_site_id AND m.user_id = v_user;
    IF NOT FOUND THEN
      IF v_inv.consumed_at IS NOT NULL THEN
        RETURN QUERY SELECT 'invite_consumed'::text, NULL::uuid, NULL::uuid, NULL::text, NULL::integer, NULL::uuid;
        RETURN;
      END IF;
      INSERT INTO atlas.memberships (site_id, user_id, role, status)
        VALUES (p_site_id, v_user, v_inv.role, 'active') RETURNING * INTO v_m;
    ELSIF v_m.status <> 'active' THEN
      RETURN QUERY SELECT 'membership_suspended'::text, NULL::uuid, NULL::uuid, NULL::text, NULL::integer, NULL::uuid;
      RETURN;
    END IF;

    IF v_inv.consumed_at IS NULL THEN
      UPDATE atlas.invitations SET consumed_at = now(), consumed_by = v_user
        WHERE id = v_inv.id AND consumed_at IS NULL AND revoked_at IS NULL;
      IF NOT FOUND THEN
        RETURN QUERY SELECT 'invite_consumed'::text, NULL::uuid, NULL::uuid, NULL::text, NULL::integer, NULL::uuid;
        RETURN;
      END IF;
    END IF;
  END IF;

  INSERT INTO atlas.sessions (site_id, user_id, membership_id, token_hash, csrf_token, browser, expires_at)
    VALUES (p_site_id, v_user, v_m.id, p_token_hash, p_csrf_token, p_browser,
            now() + make_interval(secs => p_max_seconds))
    RETURNING id INTO v_session;

  RETURN QUERY SELECT 'ok'::text, v_user, v_m.id, v_m.role, v_m.authz_version, v_session;
END;
$$;

REVOKE ALL ON FUNCTION atlas.current_site(), atlas.current_user_id(), atlas.current_token_hash(),
  atlas.current_auth_state(), atlas.site_by_slug(text), atlas.auth_invite_lookup(text),
  atlas.auth_complete_login(uuid, uuid, text, text, text, boolean, text, text, text, text, integer)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION atlas.current_site(), atlas.current_user_id(), atlas.current_token_hash(),
  atlas.current_auth_state(), atlas.site_by_slug(text), atlas.auth_invite_lookup(text),
  atlas.auth_complete_login(uuid, uuid, text, text, text, boolean, text, text, text, text, integer)
  TO atlas_app;
