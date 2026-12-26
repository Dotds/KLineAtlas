-- 授权、停用和角色变化使旧导出地址、扫描任务和旧委派失效。
CREATE FUNCTION atlas.invalidate_tasks() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,atlas AS $$
BEGIN
 DELETE FROM atlas.private_objects WHERE site_id=NEW.site_id AND owner_id=NEW.user_id AND kind IN ('export','scan');
 IF NEW.role IS DISTINCT FROM OLD.role THEN
   DELETE FROM atlas.delegations WHERE site_id=NEW.site_id AND member_id=NEW.id;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER invalidate_tasks AFTER UPDATE OF authz_version ON atlas.memberships FOR EACH ROW EXECUTE FUNCTION atlas.invalidate_tasks();
