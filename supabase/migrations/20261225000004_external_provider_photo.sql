-- Photo du prestataire : vignette intégrée à la fiche (data URI), servie aux
-- seuls membres connectés par la fonction de contact, sans fichier public.
ALTER TABLE public.external_providers
  ADD COLUMN photo text CHECK (
    photo IS NULL OR (length(photo) <= 60000 AND photo ~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$')
  );

-- Le type de retour change : la fonction doit être recréée
DROP FUNCTION public.get_outing_provider_contact(uuid);
CREATE FUNCTION public.get_outing_provider_contact(p_outing_id uuid)
RETURNS TABLE(name text, contact_name text, phone text, email text, website text, photo text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT o.provider_name, ep.contact_name, ep.phone, ep.email, ep.website, ep.photo
  FROM outings o
  JOIN external_providers ep ON ep.id = o.provider_id
  WHERE o.id = p_outing_id AND o.is_external
    AND (NOT o.is_staff_only OR is_staff(auth.uid()));
$$;
REVOKE EXECUTE ON FUNCTION public.get_outing_provider_contact(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_outing_provider_contact(uuid) TO authenticated;
