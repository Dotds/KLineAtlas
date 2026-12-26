-- 调度只枚举任务引用。读取和写入在各自成员的行策略下进行。
CREATE FUNCTION atlas.alert_jobs(slug_arg text)
RETURNS TABLE(site_id uuid,user_id uuid,membership_id uuid,role text,authz_version int,object_key text)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,atlas AS $$
 SELECT p.site_id,p.owner_id,m.id,m.role,m.authz_version,p.object_key
 FROM atlas.private_objects p JOIN atlas.memberships m ON m.site_id=p.site_id AND m.user_id=p.owner_id
 JOIN atlas.sites s ON s.id=p.site_id
 WHERE s.slug=slug_arg AND m.status='active' AND m.role<>'auditor'
 AND p.kind='alert' AND p.payload->>'enabled'='true'
 AND NOT EXISTS(SELECT 1 FROM atlas.private_objects d WHERE d.site_id=p.site_id AND d.owner_id=p.owner_id AND d.kind='erase')
$$;
REVOKE ALL ON FUNCTION atlas.alert_jobs(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION atlas.alert_jobs(text) TO atlas_app;

-- 成员任何授权变更立即使提醒失效，显式恢复才重新建立基线。
CREATE FUNCTION atlas.stop_alerts() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,atlas AS $$
BEGIN
 UPDATE atlas.private_objects SET payload=payload||'{"enabled":false,"_state":{}}'::jsonb,revision=revision+1,updated_at=now()
 WHERE site_id=NEW.site_id AND owner_id=NEW.user_id AND kind='alert' AND payload->>'enabled'='true';
 RETURN NEW;
END $$;
CREATE TRIGGER stop_alerts AFTER UPDATE OF authz_version ON atlas.memberships FOR EACH ROW EXECUTE FUNCTION atlas.stop_alerts();
CREATE TABLE atlas.deletion_ledger(site_id uuid NOT NULL,owner_id uuid NOT NULL,deleted_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(site_id,owner_id));

-- 注销中的成员不能升为站主，台账内身份不允许解冻。
CREATE FUNCTION atlas.privacy_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,atlas AS $$
BEGIN
 IF (NEW.status='active' AND EXISTS(SELECT 1 FROM atlas.deletion_ledger WHERE site_id=NEW.site_id AND owner_id=NEW.user_id))
  OR (NEW.role='owner' AND OLD.role<>'owner' AND EXISTS(SELECT 1 FROM atlas.private_objects
      WHERE site_id=NEW.site_id AND owner_id=NEW.user_id AND kind='erase')) THEN
    RAISE EXCEPTION 'account unavailable' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER privacy_guard BEFORE UPDATE ON atlas.memberships FOR EACH ROW EXECUTE FUNCTION atlas.privacy_guard();
