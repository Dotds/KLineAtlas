-- v0.9 · R09-1 ~ R09-6 · 角色管理、行情授权、站主交接与审计。
-- 由 atlas_owner 执行。应用仍只使用 atlas_app。

CREATE FUNCTION atlas.current_member() RETURNS uuid
  LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.member_id', true), '')::uuid $$;
CREATE FUNCTION atlas.current_role() RETURNS text
  LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.role', true), '') $$;

-- 管理方与审计员可读本站成员的身份资料；私人表仍只对本人开放。
CREATE POLICY memberships_view ON atlas.memberships FOR SELECT TO atlas_app
  USING (site_id = atlas.current_site() AND atlas.current_role() IN ('admin', 'owner', 'auditor'));
CREATE POLICY users_view ON atlas.users FOR SELECT TO atlas_app
  USING (atlas.current_role() IN ('admin', 'owner', 'auditor')
         AND EXISTS (SELECT 1 FROM atlas.memberships m
                     WHERE m.user_id = users.id AND m.site_id = atlas.current_site()));

-- 站点上限：供应商许可。成员授权不得超出这里允许的动作。
CREATE TABLE atlas.site_licenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES atlas.sites(id) ON DELETE CASCADE,
  provider text NOT NULL,
  market text NOT NULL,
  actions text[] NOT NULL CHECK (actions <@ ARRAY['discover','watch','quote','bars','depth','derive','store','notify','export']::text[]),
  valid_from timestamptz NOT NULL DEFAULT now(),
  valid_to timestamptz,
  basis_ref text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (valid_to IS NULL OR valid_to > valid_from),
  UNIQUE (site_id, provider, market, basis_ref)
);

-- 成员授权：空品种集合表示没有品种，ALL 表示市场内全部；拒绝优先。
CREATE TABLE atlas.grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL,
  member_id uuid NOT NULL,
  provider text NOT NULL,
  market text NOT NULL,
  instrument_scope text[] NOT NULL DEFAULT '{}',
  actions text[] NOT NULL DEFAULT '{}'
    CHECK (actions <@ ARRAY['discover','watch','quote','bars','depth','derive','store','notify','export']::text[]),
  effect text NOT NULL CHECK (effect IN ('allow', 'deny')),
  valid_from timestamptz NOT NULL DEFAULT now(),
  valid_to timestamptz,
  basis_ref text NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  CHECK (valid_to IS NULL OR valid_to > valid_from),
  FOREIGN KEY (site_id, member_id) REFERENCES atlas.memberships (site_id, id) ON DELETE CASCADE,
  FOREIGN KEY (site_id, created_by) REFERENCES atlas.memberships (site_id, id)
);
CREATE INDEX grants_member ON atlas.grants (site_id, member_id) WHERE revoked_at IS NULL;

-- 审计只追加。目标用代号，理由由操作者填写，不写入凭据、请求正文或行情。
CREATE TABLE atlas.audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  site_id uuid NOT NULL REFERENCES atlas.sites(id) ON DELETE CASCADE,
  actor_member_id uuid NOT NULL,
  target_ref text NOT NULL,
  action text NOT NULL,
  reason text NOT NULL,
  diff jsonb NOT NULL DEFAULT '{}'::jsonb,
  result text NOT NULL CHECK (result IN ('ok', 'denied')),
  trace text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (site_id, actor_member_id) REFERENCES atlas.memberships (site_id, id)
);
CREATE INDEX audit_site ON atlas.audit_log (site_id, id DESC);

CREATE TABLE atlas.transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES atlas.sites(id) ON DELETE CASCADE,
  from_member_id uuid NOT NULL,
  to_member_id uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (from_member_id <> to_member_id),
  CHECK (expires_at > created_at),
  FOREIGN KEY (site_id, from_member_id) REFERENCES atlas.memberships (site_id, id),
  FOREIGN KEY (site_id, to_member_id) REFERENCES atlas.memberships (site_id, id)
);
CREATE UNIQUE INDEX transfers_one_open ON atlas.transfers (site_id)
  WHERE accepted_at IS NULL AND cancelled_at IS NULL;

-- 品种目录：站点无关的参考数据，应用只读。
CREATE TABLE atlas.instruments (
  id text PRIMARY KEY,
  provider text NOT NULL,
  market text NOT NULL,
  kind text NOT NULL,
  native_symbol text NOT NULL,
  name text NOT NULL,
  quote_ccy text NOT NULL,
  tick numeric NOT NULL CHECK (tick > 0),
  listing_epoch integer NOT NULL DEFAULT 1 CHECK (listing_epoch >= 1),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'delisted')),
  UNIQUE (provider, market, kind, native_symbol, listing_epoch)
);

-- 成员：应用只能改状态与授权版本，角色只能由站主交接函数互换。
GRANT UPDATE (status, authz_version, updated_at) ON atlas.memberships TO atlas_app;
CREATE POLICY memberships_manage ON atlas.memberships FOR UPDATE TO atlas_app
  USING (site_id = atlas.current_site() AND (
           atlas.current_role() = 'owner'
           OR (atlas.current_role() = 'admin' AND role = 'member' AND id <> atlas.current_member())))
  WITH CHECK (site_id = atlas.current_site() AND (
           atlas.current_role() = 'owner'
           OR (atlas.current_role() = 'admin' AND role = 'member' AND id <> atlas.current_member())));
CREATE FUNCTION atlas.memberships_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.site_id <> OLD.site_id OR NEW.user_id <> OLD.user_id THEN
    RAISE EXCEPTION 'membership identity is immutable' USING ERRCODE = '42501';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND OLD.id = atlas.current_member() THEN
    RAISE EXCEPTION 'cannot change own status' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER memberships_guard BEFORE UPDATE ON atlas.memberships
  FOR EACH ROW EXECUTE FUNCTION atlas.memberships_guard();

-- 暂停成员时撤销其全部会话。会话内容对管理方不可见，撤销只能通过这个函数完成；
-- 操作者取自事务上下文，管理员只能撤销普通成员，站主不能撤销自己。
CREATE FUNCTION atlas.admin_revoke_sessions(p_site_id uuid, p_target_member uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, atlas AS $$
DECLARE
  v_role text;
  v_target_role text;
  v_count integer;
BEGIN
  v_role := atlas.current_role();
  IF v_role NOT IN ('admin', 'owner') OR p_target_member = atlas.current_member() THEN RETURN -1; END IF;
  SELECT role INTO v_target_role FROM atlas.memberships
    WHERE site_id = p_site_id AND id = p_target_member;
  IF v_target_role IS NULL OR (v_role = 'admin' AND v_target_role <> 'member') THEN RETURN -1; END IF;
  UPDATE atlas.sessions SET revoked_at = now()
    WHERE site_id = p_site_id AND membership_id = p_target_member AND revoked_at IS NULL;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END $$;

ALTER TABLE atlas.site_licenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas.site_licenses FORCE ROW LEVEL SECURITY;
CREATE POLICY site_licenses_select ON atlas.site_licenses FOR SELECT TO atlas_app
  USING (site_id = atlas.current_site());
GRANT SELECT ON atlas.site_licenses, atlas.instruments TO atlas_app;

ALTER TABLE atlas.grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas.grants FORCE ROW LEVEL SECURITY;
CREATE POLICY grants_select ON atlas.grants FOR SELECT TO atlas_app
  USING (site_id = atlas.current_site() AND (member_id = atlas.current_member()
         OR atlas.current_role() IN ('admin', 'owner', 'auditor')));
CREATE POLICY grants_write ON atlas.grants FOR INSERT TO atlas_app
  WITH CHECK (site_id = atlas.current_site() AND created_by = atlas.current_member() AND (
           (atlas.current_role() = 'owner')
           OR (atlas.current_role() = 'admin' AND EXISTS (SELECT 1 FROM atlas.memberships m
                WHERE m.site_id = grants.site_id AND m.id = grants.member_id
                  AND m.role = 'member' AND m.id <> atlas.current_member()))));
CREATE POLICY grants_update ON atlas.grants FOR UPDATE TO atlas_app
  USING (site_id = atlas.current_site() AND (
           (atlas.current_role() = 'owner')
           OR (atlas.current_role() = 'admin' AND EXISTS (SELECT 1 FROM atlas.memberships m
                WHERE m.site_id = grants.site_id AND m.id = grants.member_id
                  AND m.role = 'member' AND m.id <> atlas.current_member()))))
  WITH CHECK (site_id = atlas.current_site() AND (
           (atlas.current_role() = 'owner')
           OR (atlas.current_role() = 'admin' AND EXISTS (SELECT 1 FROM atlas.memberships m
                WHERE m.site_id = grants.site_id AND m.id = grants.member_id
                  AND m.role = 'member' AND m.id <> atlas.current_member()))));
GRANT SELECT, INSERT, UPDATE ON atlas.grants TO atlas_app;

ALTER TABLE atlas.audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas.audit_log FORCE ROW LEVEL SECURITY;
CREATE POLICY audit_insert ON atlas.audit_log FOR INSERT TO atlas_app
  WITH CHECK (site_id = atlas.current_site() AND actor_member_id = atlas.current_member()
              AND atlas.current_role() IN ('admin', 'owner'));
CREATE POLICY audit_select ON atlas.audit_log FOR SELECT TO atlas_app
  USING (site_id = atlas.current_site() AND (atlas.current_role() IN ('owner', 'auditor')
         OR (atlas.current_role() = 'admin' AND actor_member_id = atlas.current_member())));
GRANT SELECT, INSERT ON atlas.audit_log TO atlas_app;

ALTER TABLE atlas.transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas.transfers FORCE ROW LEVEL SECURITY;
CREATE POLICY transfers_select ON atlas.transfers FOR SELECT TO atlas_app
  USING (site_id = atlas.current_site() AND (from_member_id = atlas.current_member()
         OR to_member_id = atlas.current_member() OR atlas.current_role() = 'owner'));
CREATE POLICY transfers_insert ON atlas.transfers FOR INSERT TO atlas_app
  WITH CHECK (site_id = atlas.current_site() AND from_member_id = atlas.current_member()
              AND atlas.current_role() = 'owner');
CREATE POLICY transfers_cancel ON atlas.transfers FOR UPDATE TO atlas_app
  USING (site_id = atlas.current_site() AND from_member_id = atlas.current_member()
         AND atlas.current_role() = 'owner')
  WITH CHECK (site_id = atlas.current_site() AND from_member_id = atlas.current_member()
              AND atlas.current_role() = 'owner');
GRANT SELECT, INSERT, UPDATE (cancelled_at) ON atlas.transfers TO atlas_app;

-- 邀请：管理员只能邀请普通成员。
GRANT SELECT, INSERT, UPDATE ON atlas.invitations TO atlas_app;
CREATE POLICY invitations_select ON atlas.invitations FOR SELECT TO atlas_app
  USING (site_id = atlas.current_site() AND atlas.current_role() IN ('admin', 'owner'));
CREATE POLICY invitations_insert ON atlas.invitations FOR INSERT TO atlas_app
  WITH CHECK (site_id = atlas.current_site() AND atlas.current_role() IN ('admin', 'owner')
              AND (role = 'member' OR atlas.current_role() = 'owner'));
CREATE POLICY invitations_update ON atlas.invitations FOR UPDATE TO atlas_app
  USING (site_id = atlas.current_site() AND atlas.current_role() IN ('admin', 'owner')
         AND (role = 'member' OR atlas.current_role() = 'owner'))
  WITH CHECK (site_id = atlas.current_site() AND atlas.current_role() IN ('admin', 'owner')
              AND (role = 'member' OR atlas.current_role() = 'owner'));

-- 站主交接：指定人接受时互换角色、撤销双方旧会话、写入审计，全部在同一事务内。
CREATE FUNCTION atlas.admin_accept_transfer(p_site_id uuid, p_transfer_id uuid, p_trace text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, atlas AS $$
DECLARE
  v_t atlas.transfers%ROWTYPE;
  v_actor uuid := atlas.current_member();
BEGIN
  IF atlas.current_role() <> 'admin' THEN RETURN 'not_found'; END IF;
  SELECT t.* INTO v_t FROM atlas.transfers t WHERE t.id = p_transfer_id AND t.site_id = p_site_id FOR UPDATE;
  IF NOT FOUND OR v_t.to_member_id <> v_actor THEN RETURN 'not_found'; END IF;
  IF v_t.accepted_at IS NOT NULL THEN RETURN 'already'; END IF;
  IF v_t.cancelled_at IS NOT NULL THEN RETURN 'cancelled'; END IF;
  IF v_t.expires_at <= now() THEN RETURN 'expired'; END IF;
  PERFORM 1 FROM atlas.memberships WHERE site_id = p_site_id AND id = v_t.from_member_id
    AND role = 'owner' AND status = 'active' FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  PERFORM 1 FROM atlas.memberships WHERE site_id = p_site_id AND id = v_t.to_member_id
    AND role = 'admin' AND status = 'active' FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  UPDATE atlas.memberships SET role = 'admin', authz_version = authz_version + 1, updated_at = now()
    WHERE id = v_t.from_member_id;
  UPDATE atlas.memberships SET role = 'owner', authz_version = authz_version + 1, updated_at = now()
    WHERE id = v_t.to_member_id;
  UPDATE atlas.sessions SET revoked_at = now()
    WHERE site_id = p_site_id AND membership_id IN (v_t.from_member_id, v_t.to_member_id) AND revoked_at IS NULL;
  UPDATE atlas.transfers SET accepted_at = now() WHERE id = v_t.id;
  INSERT INTO atlas.audit_log (site_id, actor_member_id, target_ref, action, reason, diff, result, trace)
    VALUES (p_site_id, v_actor, 'member:' || v_t.from_member_id::text, 'transfer.accept', '站主交接',
            jsonb_build_object('from_role', 'admin', 'to_role', 'owner'), 'ok', p_trace);
  RETURN 'ok';
END $$;

REVOKE ALL ON FUNCTION atlas.current_member(), atlas.current_role(),
  atlas.admin_accept_transfer(uuid, uuid, text), atlas.admin_revoke_sessions(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION atlas.current_member(), atlas.current_role(),
  atlas.admin_accept_transfer(uuid, uuid, text), atlas.admin_revoke_sessions(uuid, uuid) TO atlas_app;
