-- Upgrade earlier reception installations. Pause delivery during the upgrade.
-- Fresh installations need only the latest 001-schema.sql.
-- Preserve all historical responses/audits; only selected hosts count from now on.
BEGIN;
ALTER TABLE visits ADD COLUMN IF NOT EXISTS is_final boolean NOT NULL DEFAULT false;
ALTER TABLE visits ADD COLUMN IF NOT EXISTS decision_source text NOT NULL DEFAULT 'none';
ALTER TABLE visits ADD COLUMN IF NOT EXISTS host_responded boolean NOT NULL DEFAULT false;
ALTER TABLE visits ADD COLUMN IF NOT EXISTS decision_version integer NOT NULL DEFAULT 0;
WITH host_counts AS (
 SELECT v.id,count(a.id) AS hosts,
  count(a.id) FILTER(WHERE a.decision='approve') AS yes,
  count(a.id) FILTER(WHERE a.decision='reject') AS no
 FROM visits v LEFT JOIN approvals a ON a.visit_id=v.id AND 'poc'=ANY(a.roles)
 WHERE v.decision_version=0 OR v.decision_source='fixed' GROUP BY v.id
), states AS (
 SELECT *,CASE WHEN yes>0 THEN 'approved' WHEN hosts>0 AND no=hosts THEN 'rejected' ELSE 'pending' END AS new_status FROM host_counts
)
UPDATE visits v SET status=s.new_status,is_final=(s.new_status<>'pending'),
 decision_source=CASE WHEN s.yes+s.no>0 THEN 'host' ELSE 'none' END,
 host_responded=(s.yes+s.no)>0,decision_version=greatest(v.decision_version,1),
 finalized_by=(SELECT a.name FROM approvals a WHERE a.visit_id=v.id AND 'poc'=ANY(a.roles) AND a.decision<>'pending' AND (s.new_status<>'approved' OR a.decision='approve') ORDER BY a.decided_at DESC NULLS LAST LIMIT 1),
 finalized_at=CASE WHEN s.new_status='pending' THEN NULL ELSE (SELECT max(a.decided_at) FROM approvals a WHERE a.visit_id=v.id AND 'poc'=ANY(a.roles) AND a.decision<>'pending' AND (s.new_status<>'approved' OR a.decision='approve')) END
FROM states s WHERE v.id=s.id;
-- Old arrival payloads can contain fixed-recipient action buttons. Do not send them.
UPDATE jobs SET status='cancelled',updated_at=now()
WHERE kind IN('arrival','outcome') AND status IN('pending','failed') AND payload->>'_policy' IS DISTINCT FROM 'host_only';
COMMIT;
