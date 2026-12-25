-- Sorties prestataire, lot 2 : attestation RC pro, alerte d'expiration, export des participants.

-- 1. Attestations RC pro : stockage privé --------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('provider-documents', 'provider-documents', false, 10485760,
        ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO NOTHING;

CREATE POLICY "Admins and organizers can manage provider documents" ON storage.objects
  FOR ALL TO authenticated
  USING (bucket_id = 'provider-documents'
         AND (public.has_role(auth.uid(), 'admin') OR public.has_role(auth.uid(), 'organizer')))
  WITH CHECK (bucket_id = 'provider-documents'
         AND (public.has_role(auth.uid(), 'admin') OR public.has_role(auth.uid(), 'organizer')));

-- 2. Alerte e-mail (fonction send-reminders) ------------------------------------
-- Dernière alerte envoyée, liée à la date d'expiration : un renouvellement la réarme.
ALTER TABLE public.external_providers ADD COLUMN insurance_alert_key text;
COMMENT ON COLUMN public.external_providers.insurance_alert_key IS 'Dernière alerte RC pro envoyée : <date d''expiration>:soon ou <date d''expiration>:expired';

-- 3. Liste des participants à transmettre au prestataire ------------------------
CREATE FUNCTION public.get_external_participants_export(p_outing_id uuid)
RETURNS TABLE(last_name text, first_name text, phone text, apnea_level text,
              emergency_contact_name text, emergency_contact_phone text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM outings o
    WHERE o.id = p_outing_id AND o.is_external
      AND (has_role(auth.uid(), 'admin') OR o.organizer_id = auth.uid())
  ) THEN
    RAISE EXCEPTION 'Non autorisé';
  END IF;

  RETURN QUERY
  SELECT p.last_name, p.first_name, COALESCE(NULLIF(d.phone, ''), p.phone),
         COALESCE(lvl.apnea_level, p.apnea_level),
         d.emergency_contact_name, d.emergency_contact_phone
  FROM reservations r
  JOIN profiles p ON p.id = r.user_id
  LEFT JOIN LATERAL (
    SELECT c.* FROM club_members_directory c WHERE lower(c.email) = lower(p.email) LIMIT 1
  ) d ON true
  LEFT JOIN LATERAL (
    -- Dernier niveau renseigné : une saison renouvelée sans niveau ne masque pas la précédente
    SELECT m.apnea_level FROM membership_yearly_status m
    WHERE m.member_id = d.id AND m.apnea_level IS NOT NULL
      AND m.season_year <= EXTRACT(year FROM now() + interval '4 months')
    ORDER BY m.season_year DESC LIMIT 1
  ) lvl ON true
  WHERE r.outing_id = p_outing_id AND r.status = 'confirmé'
  ORDER BY lower(p.last_name), lower(p.first_name);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.get_external_participants_export(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_external_participants_export(uuid) TO authenticated;
