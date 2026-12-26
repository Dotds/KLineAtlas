-- 代授权范围独立于本人行情。站主负责配置。
CREATE TABLE atlas.delegations (
  site_id uuid NOT NULL, member_id uuid NOT NULL, rules jsonb NOT NULL,
  PRIMARY KEY (site_id,member_id),
  FOREIGN KEY (site_id,member_id) REFERENCES atlas.memberships(site_id,id) ON DELETE CASCADE
);
ALTER TABLE atlas.delegations ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas.delegations FORCE ROW LEVEL SECURITY;
CREATE POLICY own_limits ON atlas.delegations FOR SELECT TO atlas_app
 USING (site_id=atlas.current_site() AND member_id=atlas.current_member());
CREATE POLICY manage_limits ON atlas.delegations FOR ALL TO atlas_app
 USING (site_id=atlas.current_site() AND atlas.current_role()='owner')
 WITH CHECK (site_id=atlas.current_site() AND atlas.current_role()='owner');
GRANT SELECT,INSERT,UPDATE,DELETE ON atlas.delegations TO atlas_app;

CREATE FUNCTION atlas.change_role(target uuid, new_role text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,atlas AS $$
BEGIN
 IF atlas.current_role() IS DISTINCT FROM 'owner' OR target=atlas.current_member()
    OR new_role NOT IN ('member','admin','auditor') THEN RETURN false; END IF;
 UPDATE atlas.memberships SET role=new_role, authz_version=authz_version+1,updated_at=now()
 WHERE id=target AND site_id=atlas.current_site() AND role<>'owner';
 IF NOT FOUND THEN RETURN false; END IF;
 DELETE FROM atlas.delegations WHERE member_id=target;
 UPDATE atlas.grants SET revoked_at=now() WHERE member_id=target AND revoked_at IS NULL;
 UPDATE atlas.sessions SET revoked_at=now() WHERE membership_id=target AND revoked_at IS NULL;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION atlas.change_role(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION atlas.change_role(uuid,text) TO atlas_app;
ALTER TABLE atlas.invitations DROP CONSTRAINT invitations_role_check;
ALTER TABLE atlas.invitations ADD CHECK (role IN ('member','admin','auditor','owner'));
