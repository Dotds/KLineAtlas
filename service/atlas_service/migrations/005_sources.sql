-- 旧记录不得被自动当作多人许可。明确核验后方可启用。
ALTER TABLE atlas.site_licenses ADD COLUMN audience text NOT NULL DEFAULT 'personal' CHECK (audience IN ('personal','site')),
 ADD COLUMN verified_at timestamptz;
ALTER TABLE atlas.instruments ADD COLUMN venue text NOT NULL DEFAULT '',
 ADD COLUMN source_epoch text NOT NULL DEFAULT '';
CREATE TABLE atlas.calendar (
 venue text NOT NULL, day date NOT NULL, sessions jsonb NOT NULL,
 basis_ref text NOT NULL CHECK(length(trim(basis_ref))>0), PRIMARY KEY(venue,day)
);
GRANT SELECT ON atlas.calendar TO atlas_app;
