-- 小型私人聚合。服务按种类及对象键锁定，不接收客户端的所有者字段。
CREATE TABLE atlas.private_objects (
 site_id uuid NOT NULL, owner_id uuid NOT NULL,
 kind text NOT NULL, object_key text NOT NULL,
 revision bigint NOT NULL CHECK(revision>0), payload jsonb NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now(), created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(site_id,owner_id,kind,object_key),
 FOREIGN KEY(site_id,owner_id) REFERENCES atlas.memberships(site_id,user_id) ON DELETE CASCADE
);
ALTER TABLE atlas.private_objects ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas.private_objects FORCE ROW LEVEL SECURITY;
CREATE POLICY mine ON atlas.private_objects TO atlas_app
 USING (site_id=atlas.current_site() AND owner_id=atlas.current_user_id())
 WITH CHECK (site_id=atlas.current_site() AND owner_id=atlas.current_user_id());
GRANT SELECT,INSERT,DELETE,UPDATE(payload,revision,updated_at) ON atlas.private_objects TO atlas_app;
CREATE INDEX private_cleanup ON atlas.private_objects(kind,updated_at);
CREATE FUNCTION atlas.check_member_version(expected int) RETURNS boolean LANGUAGE plpgsql
SECURITY DEFINER SET search_path=pg_catalog,atlas AS $$
BEGIN
 PERFORM 1 FROM atlas.memberships WHERE site_id=atlas.current_site() AND id=atlas.current_member()
 AND user_id=atlas.current_user_id() AND status='active' AND authz_version=expected FOR SHARE;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION atlas.check_member_version(int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION atlas.check_member_version(int) TO atlas_app;
