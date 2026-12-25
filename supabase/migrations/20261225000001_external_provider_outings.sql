-- Sorties confiées à un prestataire externe (lot 1).
-- Le prestataire encadre, assure et sécurise ; le club référence la sortie et gère les inscriptions.

-- 1. Prestataires -----------------------------------------------------------
CREATE TABLE public.external_providers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 120),
  contact_name text,
  phone text,
  email text,
  website text CHECK (website IS NULL OR website ~* '^https?://[^\s<>"'']+$'),
  siret text CHECK (siret IS NULL OR siret ~ '^[0-9]{14}$'),
  insurance_company text,
  insurance_expiry date,
  insurance_document_path text,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid DEFAULT auth.uid(), -- sans clé étrangère vers profiles
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX external_providers_name_key ON public.external_providers (lower(btrim(name)));

ALTER TABLE public.external_providers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.external_providers FROM anon;

CREATE POLICY "Staff can view providers" ON public.external_providers
  FOR SELECT TO authenticated
  USING (public.is_staff(auth.uid()) OR public.is_current_user_encadrant());
CREATE POLICY "Staff can create providers" ON public.external_providers
  FOR INSERT TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin') OR public.has_role(auth.uid(), 'organizer') OR public.is_current_user_encadrant());
CREATE POLICY "Admins and organizers can update providers" ON public.external_providers
  FOR UPDATE TO authenticated
  USING (public.has_role(auth.uid(), 'admin') OR public.has_role(auth.uid(), 'organizer'))
  WITH CHECK (public.has_role(auth.uid(), 'admin') OR public.has_role(auth.uid(), 'organizer'));
CREATE POLICY "Admins can delete providers" ON public.external_providers
  FOR DELETE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE TRIGGER update_external_providers_updated_at
  BEFORE UPDATE ON public.external_providers
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- 2. Sorties ----------------------------------------------------------------
ALTER TABLE public.outings
  ADD COLUMN is_external boolean NOT NULL DEFAULT false,
  ADD COLUMN provider_id uuid REFERENCES public.external_providers(id) ON DELETE RESTRICT,
  ADD COLUMN provider_name text, -- copie du nom, lisible par tous (la fiche prestataire est réservée au staff)
  ADD COLUMN price_per_person numeric(8,2) CHECK (price_per_person IS NULL OR price_per_person >= 0),
  ADD COLUMN payment_deadline date,
  ADD COLUMN cancellation_deadline date,
  ADD COLUMN external_conditions text CHECK (external_conditions IS NULL OR length(external_conditions) <= 2000);
CREATE INDEX idx_outings_provider_id ON public.outings (provider_id) WHERE provider_id IS NOT NULL;

COMMENT ON COLUMN public.outings.is_external IS 'Sortie organisée et encadrée par un prestataire externe : hors statistiques d''activité du club';

CREATE OR REPLACE FUNCTION public.enforce_external_outing_rules()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_name text;
  v_active boolean;
  v_new_provider boolean;
BEGIN
  -- Marqueur figé dès le premier inscrit (hors SQL direct / service)
  IF TG_OP = 'UPDATE' AND auth.uid() IS NOT NULL
     AND (NEW.is_external IS DISTINCT FROM OLD.is_external OR NEW.provider_id IS DISTINCT FROM OLD.provider_id)
     AND EXISTS (SELECT 1 FROM reservations r WHERE r.outing_id = NEW.id AND r.status IN ('confirmé', 'en_attente')) THEN
    RAISE EXCEPTION 'Des membres sont déjà inscrits : le prestataire de la sortie ne peut plus être modifié.';
  END IF;

  IF NOT NEW.is_external THEN
    NEW.provider_id := NULL;
    NEW.provider_name := NULL;
    NEW.price_per_person := NULL;
    NEW.payment_deadline := NULL;
    NEW.cancellation_deadline := NULL;
    NEW.external_conditions := NULL;
    RETURN NEW;
  END IF;

  IF NEW.provider_id IS NULL THEN
    RAISE EXCEPTION 'Le prestataire est obligatoire pour une sortie prestataire.';
  END IF;

  v_new_provider := TG_OP = 'INSERT';
  IF TG_OP = 'UPDATE' THEN
    v_new_provider := NEW.provider_id IS DISTINCT FROM OLD.provider_id;
  END IF;
  IF v_new_provider THEN
    SELECT name, is_active INTO v_name, v_active FROM external_providers WHERE id = NEW.provider_id;
    IF v_name IS NULL OR NOT v_active THEN
      RAISE EXCEPTION 'Prestataire introuvable ou inactif.';
    END IF;
    NEW.provider_name := btrim(v_name);
  ELSE
    NEW.provider_name := OLD.provider_name;
  END IF;

  IF NEW.is_invite_only THEN
    RAISE EXCEPTION 'Une sortie prestataire ne peut pas être sur invitation : chaque participant doit accepter l''avertissement.';
  END IF;
  IF COALESCE(NEW.is_poss_locked, false) OR NEW.poss_path IS NOT NULL THEN
    RAISE EXCEPTION 'Le POSS ne s''applique pas à une sortie prestataire.';
  END IF;

  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_enforce_external_outing_rules
  BEFORE INSERT OR UPDATE ON public.outings
  FOR EACH ROW EXECUTE FUNCTION public.enforce_external_outing_rules();

-- 3. Réservations (colonnes) et lien de paiement HelloAsso --------------------------------------------
ALTER TABLE public.reservations
  ADD COLUMN external_terms_accepted_at timestamptz,
  ADD COLUMN external_terms_version text,
  ADD COLUMN payment_status text CHECK (payment_status IS NULL OR payment_status IN ('a_regler', 'regle', 'rembourse')),
  ADD COLUMN payment_updated_at timestamptz,
  -- Pas de clé étrangère vers profiles : une seconde relation rendrait
  -- ambiguës les jointures `profile:profiles(...)` de l'application.
  ADD COLUMN payment_updated_by uuid;

-- Table séparée : `outings` est lisible publiquement, alors que le lien n'est
-- communiqué qu'aux inscrits confirmés (jamais en liste d'attente).
CREATE TABLE public.outing_payment_links (
  outing_id uuid PRIMARY KEY REFERENCES public.outings(id) ON DELETE CASCADE,
  helloasso_url text NOT NULL
    CHECK (length(helloasso_url) <= 500 AND helloasso_url ~* '^https://([a-z0-9-]+\.)*helloasso\.com(/[^\s<>"'']*)?$'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.outing_payment_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.outing_payment_links FROM anon;

CREATE POLICY "Managers and confirmed participants can view payment link" ON public.outing_payment_links
  FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'admin') OR public.has_role(auth.uid(), 'organizer')
    OR EXISTS (SELECT 1 FROM public.outings o WHERE o.id = outing_id AND o.organizer_id = auth.uid())
    OR EXISTS (SELECT 1 FROM public.reservations r
               WHERE r.outing_id = outing_payment_links.outing_id AND r.user_id = auth.uid()
                 AND r.status = 'confirmé' AND r.external_terms_accepted_at IS NOT NULL)
  );
CREATE POLICY "Admins and organizers can manage payment link" ON public.outing_payment_links
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin') OR public.has_role(auth.uid(), 'organizer'))
  WITH CHECK (public.has_role(auth.uid(), 'admin') OR public.has_role(auth.uid(), 'organizer'));

CREATE TRIGGER update_outing_payment_links_updated_at
  BEFORE UPDATE ON public.outing_payment_links
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- 4. Réservations : acceptation de l'avertissement et règlement --------------
CREATE OR REPLACE FUNCTION public.enforce_external_reservation_rules()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_external boolean;
  v_price numeric;
  v_organizer uuid;
  v_uid uuid := auth.uid();
  v_self boolean;
  v_manager boolean;
  v_accepts boolean;
  c_terms constant text := 'Vous devez accepter l''avertissement « sortie prestataire » pour vous inscrire.';
BEGIN
  SELECT is_external, price_per_person, organizer_id INTO v_external, v_price, v_organizer
  FROM outings WHERE id = NEW.outing_id;

  IF NOT COALESCE(v_external, false) THEN
    NEW.external_terms_accepted_at := NULL;
    NEW.external_terms_version := NULL;
    NEW.payment_status := NULL;
    NEW.payment_updated_at := NULL;
    NEW.payment_updated_by := NULL;
    RETURN NEW;
  END IF;

  v_self := v_uid IS NOT NULL AND v_uid = NEW.user_id;
  v_manager := v_uid IS NULL OR v_uid = v_organizer OR has_role(v_uid, 'admin');
  v_accepts := v_self AND NEW.external_terms_accepted_at IS NOT NULL
               AND NULLIF(btrim(NEW.external_terms_version), '') IS NOT NULL;

  IF NEW.group_number IS NOT NULL THEN
    RAISE EXCEPTION 'Les palanquées ne s''appliquent pas à une sortie prestataire.';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF v_self AND NOT v_accepts THEN
      RAISE EXCEPTION USING MESSAGE = c_terms;
    END IF;
    NEW.created_at := now();
    NEW.payment_status := CASE WHEN COALESCE(v_price, 0) > 0 THEN 'a_regler' END;
    NEW.payment_updated_at := NULL;
    NEW.payment_updated_by := NULL;
  ELSE
    IF NEW.user_id <> OLD.user_id OR NEW.outing_id <> OLD.outing_id THEN
      RAISE EXCEPTION 'Une réservation ne peut pas être transférée.';
    END IF;

    IF OLD.status = 'annulé' AND NEW.status <> 'annulé' THEN
      -- Réinscription : nouvelle acceptation exigée, reprise en fin de file
      v_accepts := v_accepts AND NEW.external_terms_accepted_at IS DISTINCT FROM OLD.external_terms_accepted_at;
      IF v_self AND NOT v_accepts THEN
        RAISE EXCEPTION USING MESSAGE = c_terms;
      END IF;
      NEW.created_at := now();
    ELSIF v_accepts AND OLD.external_terms_accepted_at IS NULL THEN
      -- Première acceptation d'un participant ajouté par le référent
      NEW.created_at := now();
    ELSE
      v_accepts := NULL; -- acceptation inchangée
      NEW.created_at := OLD.created_at;
      NEW.external_terms_accepted_at := OLD.external_terms_accepted_at;
      NEW.external_terms_version := OLD.external_terms_version;
    END IF;

    IF NEW.payment_status IS DISTINCT FROM OLD.payment_status THEN
      IF NOT v_manager THEN
        RAISE EXCEPTION 'Seuls le référent et les administrateurs peuvent modifier le règlement.';
      END IF;
      NEW.payment_updated_at := now();
      NEW.payment_updated_by := v_uid;
    ELSE
      NEW.payment_updated_at := OLD.payment_updated_at;
      NEW.payment_updated_by := OLD.payment_updated_by;
      IF OLD.status = 'annulé' AND NEW.status <> 'annulé' AND OLD.payment_status = 'rembourse' THEN
        NEW.payment_status := 'a_regler';
      END IF;
    END IF;
  END IF;

  IF v_accepts THEN
    NEW.external_terms_accepted_at := now();
  ELSIF v_accepts IS NOT NULL THEN
    NEW.external_terms_accepted_at := NULL;
    NEW.external_terms_version := NULL;
  END IF;

  -- Personne n'accepte à la place du participant : sans acceptation, la place
  -- reste en attente. (Les inscriptions déjà confirmées ne sont pas touchées.)
  IF NEW.status = 'confirmé' AND NEW.external_terms_accepted_at IS NULL THEN
    IF TG_OP = 'UPDATE' THEN
      IF OLD.status = 'confirmé' THEN RETURN NEW; END IF;
    END IF;
    IF v_self THEN
      RAISE EXCEPTION USING MESSAGE = c_terms;
    END IF;
    NEW.status := 'en_attente';
  END IF;

  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_enforce_external_reservation_rules
  BEFORE INSERT OR UPDATE ON public.reservations
  FOR EACH ROW EXECUTE FUNCTION public.enforce_external_reservation_rules();

-- 5. Pas de co-encadrant du club -------------------------------------------
CREATE OR REPLACE FUNCTION public.block_co_instructor_on_external_outing()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM outings WHERE id = NEW.outing_id AND is_external) THEN
    RAISE EXCEPTION 'Une sortie prestataire n''a pas de co-encadrant du club.';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_block_co_instructor_on_external_outing
  BEFORE INSERT OR UPDATE ON public.outing_co_instructors
  FOR EACH ROW EXECUTE FUNCTION public.block_co_instructor_on_external_outing();

-- 6. Capacité et liste d'attente --------------------------------------------
-- Sorties prestataire : pas de priorité au référent, et seuls les membres
-- ayant accepté l'avertissement sont promus.
CREATE OR REPLACE FUNCTION public.enforce_outing_capacity(p_outing_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_max int;
  v_invite_only boolean;
  v_external boolean;
  v_confirmed int;
BEGIN
  SELECT max_participants, is_invite_only, is_external INTO v_max, v_invite_only, v_external
  FROM public.outings WHERE id = p_outing_id;
  IF v_max IS NULL OR v_invite_only THEN RETURN; END IF;

  WITH ranked AS (
    SELECT r.id,
      row_number() OVER (
        ORDER BY
          CASE
            WHEN v_external THEN 2
            WHEN r.user_id = o.organizer_id THEN 0
            WHEN EXISTS (SELECT 1 FROM public.outing_co_instructors c
                         WHERE c.outing_id = r.outing_id AND c.user_id = r.user_id) THEN 1
            ELSE 2
          END,
          r.created_at
      ) AS rn
    FROM public.reservations r
    JOIN public.outings o ON o.id = r.outing_id
    WHERE r.outing_id = p_outing_id AND r.status = 'confirmé'
  )
  UPDATE public.reservations
  SET status = 'en_attente'
  WHERE id IN (SELECT id FROM ranked WHERE rn > v_max);

  SELECT count(*) INTO v_confirmed FROM public.reservations
  WHERE outing_id = p_outing_id AND status = 'confirmé';

  IF v_confirmed < v_max THEN
    UPDATE public.reservations
    SET status = 'confirmé'
    WHERE id IN (
      SELECT id FROM public.reservations
      WHERE outing_id = p_outing_id AND status = 'en_attente'
        AND (NOT v_external OR external_terms_accepted_at IS NOT NULL)
      ORDER BY created_at
      LIMIT (v_max - v_confirmed)
    );
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.promote_from_waitlist()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  next_waiting UUID;
  max_spots INTEGER;
  v_external BOOLEAN;
  confirmed_count INTEGER;
BEGIN
  -- Only process if status changed to 'annulé'
  IF NEW.status = 'annulé' AND (OLD.status IS NULL OR OLD.status != 'annulé') THEN
    SELECT max_participants, is_external INTO max_spots, v_external
    FROM public.outings WHERE id = NEW.outing_id;

    SELECT COUNT(*) INTO confirmed_count FROM public.reservations
    WHERE outing_id = NEW.outing_id AND status = 'confirmé';

    -- If there's room, promote the first waiting person
    IF confirmed_count < max_spots THEN
      SELECT id INTO next_waiting FROM public.reservations
      WHERE outing_id = NEW.outing_id AND status = 'en_attente'
        AND (NOT v_external OR external_terms_accepted_at IS NOT NULL)
      ORDER BY created_at ASC
      LIMIT 1;

      IF next_waiting IS NOT NULL THEN
        UPDATE public.reservations SET status = 'confirmé' WHERE id = next_waiting;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

-- 7. Création et coordonnées du prestataire ----------------------------------
-- Le créateur est « référent club » : il n'est pas inscrit d'office.
CREATE OR REPLACE FUNCTION public.create_external_outing(p_outing jsonb, p_helloasso_url text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_id uuid;
BEGIN
  IF auth.uid() IS NULL
     OR NOT (has_role(auth.uid(), 'admin') OR has_role(auth.uid(), 'organizer') OR is_current_user_encadrant()) THEN
    RAISE EXCEPTION 'Non autorisé';
  END IF;

  INSERT INTO outings (
    title, description, date_time, end_date, water_entry_time, water_exit_time,
    location, location_id, outing_type, max_participants, organizer_id, is_staff_only,
    dive_mode, is_external, provider_id, price_per_person,
    payment_deadline, cancellation_deadline, external_conditions, cover_image_url
  ) VALUES (
    p_outing->>'title', NULLIF(p_outing->>'description', ''),
    (p_outing->>'date_time')::timestamptz, (p_outing->>'end_date')::timestamptz,
    (p_outing->>'water_entry_time')::time, (p_outing->>'water_exit_time')::time,
    p_outing->>'location', NULLIF(p_outing->>'location_id', '')::uuid,
    (p_outing->>'outing_type')::outing_type, (p_outing->>'max_participants')::int,
    auth.uid(), COALESCE((p_outing->>'is_staff_only')::boolean, false),
    NULLIF(p_outing->>'dive_mode', ''), true, (p_outing->>'provider_id')::uuid,
    (p_outing->>'price_per_person')::numeric,
    NULLIF(p_outing->>'payment_deadline', '')::date, NULLIF(p_outing->>'cancellation_deadline', '')::date,
    NULLIF(btrim(p_outing->>'external_conditions'), ''), NULLIF(p_outing->>'cover_image_url', '')
  ) RETURNING id INTO v_id;

  IF NULLIF(btrim(p_helloasso_url), '') IS NOT NULL THEN
    INSERT INTO outing_payment_links (outing_id, helloasso_url) VALUES (v_id, btrim(p_helloasso_url));
  END IF;

  RETURN v_id;
END;
$$;

-- Contact visible des membres, sans SIRET ni assurance
CREATE OR REPLACE FUNCTION public.get_outing_provider_contact(p_outing_id uuid)
RETURNS TABLE(name text, contact_name text, phone text, email text, website text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT o.provider_name, ep.contact_name, ep.phone, ep.email, ep.website
  FROM outings o
  JOIN external_providers ep ON ep.id = o.provider_id
  WHERE o.id = p_outing_id AND o.is_external
    AND (NOT o.is_staff_only OR is_staff(auth.uid()));
$$;

REVOKE EXECUTE ON FUNCTION public.create_external_outing(jsonb, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.get_outing_provider_contact(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_external_outing(jsonb, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_outing_provider_contact(uuid) TO authenticated;

-- 8. Datawarehouse Power BI ---------------------------------------------------
-- Les participations restent synchronisées (niveaux individuels) et portent un
-- drapeau à filtrer dans les mesures d'activité du club.
ALTER TABLE public.fait_participation ADD COLUMN sortie_prestataire boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.compute_encadrant_principal()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  -- Le référent d'une sortie prestataire n'est pas un encadrant
  SELECT CASE WHEN o.is_external THEN NULL ELSE p.first_name || ' ' || UPPER(p.last_name) END
  INTO NEW.encadrant_principal
  FROM public.outings o
  JOIN public.profiles p ON o.organizer_id = p.id
  WHERE o.id = NEW.sortie_id::uuid;

  NEW.sortie_prestataire := COALESCE(
    (SELECT o.is_external FROM public.outings o WHERE o.id = NEW.sortie_id::uuid), false);

  RETURN NEW;
END;
$function$;
