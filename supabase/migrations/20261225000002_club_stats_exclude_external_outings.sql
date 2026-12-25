-- Statistiques d'activité du club : hors sorties prestataire.
-- Les fonctions en place sont conservées telles quelles, seul le filtre
-- « NOT o.is_external » est ajouté à chaque sous-requête sur `outings`.
DO $do$
DECLARE
  v_rule record;
  v_def text;
BEGIN
  FOR v_rule IN
    SELECT * FROM (VALUES
      ('public.get_club_stats(integer)',              'o.date_time <= end_of_year',         11),
      ('public.get_encadrant_monthly_stats(integer)', 'AND o.organizer_id IS NOT NULL',      1),
      ('public.get_encadrant_outings_detail(integer)','AND o.organizer_id IS NOT NULL',      1),
      ('public.get_outings_list(integer)',            'AND o.is_deleted = false',            1)
    ) AS t(fn, anchor, expected)
  LOOP
    v_def := pg_get_functiondef(v_rule.fn::regprocedure);
    CONTINUE WHEN position('is_external' IN v_def) > 0;
    IF (length(v_def) - length(replace(v_def, v_rule.anchor, ''))) / length(v_rule.anchor) <> v_rule.expected THEN
      RAISE EXCEPTION 'Définition inattendue de %, filtre non appliqué', v_rule.fn;
    END IF;
    EXECUTE replace(v_def, v_rule.anchor, v_rule.anchor || ' AND NOT o.is_external');
  END LOOP;
END
$do$;
