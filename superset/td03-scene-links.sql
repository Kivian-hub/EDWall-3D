-- TD-03 Superset link template (not executed in TD-03: no local Superset runtime).
-- Replace <VIEWER_ORIGIN>, <SNAPSHOT_ID> and <REVISION> with the pinned hosted values.
SELECT code,
       display_name,
       kind,
       '<VIEWER_ORIGIN>/r/<SNAPSHOT_ID>/<REVISION>/viewer.html#tag='
         || code || '&side=20&mode=context&view=iso&opacity=26' AS scene_url
FROM registry
WHERE code IN ('EL201', 'EL202')
ORDER BY code;
