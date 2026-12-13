-- Membres féminines du bureau (saison en cours), pour accorder les titres.
-- RPC dédié : évite DROP/CREATE de get_trombinoscope_members, n'expose que des identifiants.
CREATE OR REPLACE FUNCTION public.get_trombinoscope_feminine_board()
 RETURNS TABLE(member_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT cmd.id
  FROM public.club_members_directory cmd
  JOIN public.membership_yearly_status mys ON mys.member_id = cmd.id
  WHERE cmd.gender = 'Femme'
    AND mys.board_role IS NOT NULL
    AND mys.season_year = CASE
      WHEN EXTRACT(MONTH FROM CURRENT_DATE) >= 9
      THEN EXTRACT(YEAR FROM CURRENT_DATE)::integer + 1
      ELSE EXTRACT(YEAR FROM CURRENT_DATE)::integer
    END;
$function$;

REVOKE EXECUTE ON FUNCTION public.get_trombinoscope_feminine_board() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_trombinoscope_feminine_board() TO authenticated;
