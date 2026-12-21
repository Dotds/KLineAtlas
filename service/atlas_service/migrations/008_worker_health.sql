-- 仅记录本站最近一个完整调度轮次，不包含规则、个人标识和行情。
CREATE TABLE atlas.worker_health (
  site_id uuid PRIMARY KEY REFERENCES atlas.sites(id) ON DELETE CASCADE,
  completed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE atlas.worker_health ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas.worker_health FORCE ROW LEVEL SECURITY;
CREATE POLICY read_worker ON atlas.worker_health FOR SELECT TO atlas_app
 USING (site_id = atlas.current_site() AND atlas.current_role() IN ('worker','admin','owner','auditor'));
CREATE POLICY insert_worker ON atlas.worker_health FOR INSERT TO atlas_app
 WITH CHECK (site_id = atlas.current_site() AND atlas.current_role()='worker');
CREATE POLICY update_worker ON atlas.worker_health FOR UPDATE TO atlas_app
 USING (site_id = atlas.current_site() AND atlas.current_role()='worker');
GRANT SELECT, INSERT(site_id), UPDATE(completed_at) ON atlas.worker_health TO atlas_app;
