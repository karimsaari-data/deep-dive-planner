-- Niveau des membres (Power BI) calculé sur l'année civile en cours, comme dans l'application.
-- nb_sorties_total reste le cumul de toutes les sorties ; nb_sorties_annee détermine le niveau.
ALTER TABLE public.fait_niveau_membre ADD COLUMN IF NOT EXISTS nb_sorties_annee smallint NOT NULL DEFAULT 0;
COMMENT ON COLUMN public.fait_niveau_membre.nb_sorties_total IS 'Sorties cumulées depuis la mise en service de l''application';
COMMENT ON COLUMN public.fait_niveau_membre.nb_sorties_annee IS 'Sorties de l''année civile en cours : détermine niveau_id';

CREATE OR REPLACE FUNCTION public.recalc_niveau_membre(p_membre_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_debut date := date_trunc('year', now() AT TIME ZONE 'Europe/Paris')::date;
  v_total smallint;
  v_annee smallint;
  v_niv   smallint;
BEGIN
  -- Garde-fou : membre non identifié -> aucun niveau à recalculer.
  IF p_membre_id IS NULL THEN
    RETURN;
  END IF;

  SELECT COALESCE(SUM(total), 0), COALESCE(SUM(annee), 0) INTO v_total, v_annee FROM (
    SELECT COUNT(DISTINCT sortie_id) AS total,
           COUNT(DISTINCT sortie_id) FILTER (WHERE date_id >= v_debut) AS annee
    FROM public.fait_participation
    WHERE membre_id = p_membre_id AND present = 1
    UNION ALL
    SELECT COUNT(DISTINCT sortie_id),
           COUNT(DISTINCT sortie_id) FILTER (WHERE date_id >= v_debut)
    FROM public.fait_participation_historique
    WHERE membre_id = p_membre_id
  ) s;

  SELECT niveau_id INTO v_niv
  FROM public.dim_niveau
  WHERE v_annee >= seuil_min
  ORDER BY seuil_min DESC
  LIMIT 1;

  INSERT INTO public.fait_niveau_membre (membre_id, nb_sorties_total, nb_sorties_annee, niveau_id, updated_at)
  VALUES (p_membre_id, v_total, v_annee, v_niv, now())
  ON CONFLICT (membre_id) DO UPDATE
    SET nb_sorties_total = v_total,
        nb_sorties_annee = v_annee,
        niveau_id        = v_niv,
        updated_at       = now();
END;
$function$;

SELECT public.recalc_niveau_membre(membre_id) FROM public.fait_niveau_membre;

-- Changement d'année : chaque nuit, recalcule les membres dont le niveau date d'une année antérieure.
-- Sans effet le reste de l'année ; un passage manqué est rattrapé la nuit suivante.
SELECT cron.schedule('dwh-niveaux-annee', '10 0 * * *', $cron$
  SELECT public.recalc_niveau_membre(membre_id) FROM public.fait_niveau_membre
  WHERE updated_at < date_trunc('year', now() AT TIME ZONE 'Europe/Paris') AT TIME ZONE 'Europe/Paris';
$cron$);
