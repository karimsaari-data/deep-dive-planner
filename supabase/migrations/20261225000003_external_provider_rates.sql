-- Tarifs des prestataires : participation fixe des adhérents (paramétrable) et
-- coût du bateau selon le départ. L'association finance la différence.

ALTER TABLE public.external_providers
  ADD COLUMN member_price numeric(8,2) NOT NULL DEFAULT 20 CHECK (member_price >= 0);
COMMENT ON COLUMN public.external_providers.member_price IS 'Participation par adhérent proposée par défaut (20 €) à la création d''une sortie';

CREATE TABLE public.external_provider_rates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id uuid NOT NULL REFERENCES public.external_providers(id) ON DELETE CASCADE,
  label text NOT NULL CHECK (length(btrim(label)) BETWEEN 2 AND 80),
  boat_cost numeric(8,2) NOT NULL CHECK (boat_cost >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX external_provider_rates_label_key
  ON public.external_provider_rates (provider_id, lower(btrim(label)));
ALTER TABLE public.external_provider_rates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.external_provider_rates FROM anon;

CREATE POLICY "Staff can view provider rates" ON public.external_provider_rates
  FOR SELECT TO authenticated
  USING (public.is_staff(auth.uid()) OR public.is_current_user_encadrant());
CREATE POLICY "Admins and organizers can manage provider rates" ON public.external_provider_rates
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin') OR public.has_role(auth.uid(), 'organizer'))
  WITH CHECK (public.has_role(auth.uid(), 'admin') OR public.has_role(auth.uid(), 'organizer'));

-- Coût retenu pour chaque sortie. Table séparée : `outings` est lisible publiquement.
CREATE TABLE public.outing_provider_costs (
  outing_id uuid PRIMARY KEY REFERENCES public.outings(id) ON DELETE CASCADE,
  rate_id uuid REFERENCES public.external_provider_rates(id) ON DELETE SET NULL,
  departure text NOT NULL,
  boat_cost numeric(8,2) NOT NULL CHECK (boat_cost >= 0)
);
CREATE INDEX idx_outing_provider_costs_rate_id ON public.outing_provider_costs (rate_id);
ALTER TABLE public.outing_provider_costs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.outing_provider_costs FROM anon;

CREATE POLICY "Managers can view outing costs" ON public.outing_provider_costs
  FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin') OR public.has_role(auth.uid(), 'organizer')
    OR EXISTS (SELECT 1 FROM public.outings o WHERE o.id = outing_id AND o.organizer_id = auth.uid()));
CREATE POLICY "Admins and organizers can manage outing costs" ON public.outing_provider_costs
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin') OR public.has_role(auth.uid(), 'organizer'))
  WITH CHECK (public.has_role(auth.uid(), 'admin') OR public.has_role(auth.uid(), 'organizer'));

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

  -- Tarif du départ choisi : copié pour que l'historique ne bouge pas si le tarif change
  IF NULLIF(p_outing->>'rate_id', '') IS NOT NULL THEN
    INSERT INTO outing_provider_costs (outing_id, rate_id, departure, boat_cost)
    SELECT v_id, r.id, r.label, r.boat_cost
    FROM external_provider_rates r
    WHERE r.id = (p_outing->>'rate_id')::uuid AND r.provider_id = (p_outing->>'provider_id')::uuid;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Tarif introuvable pour ce prestataire.';
    END IF;
  END IF;

  RETURN v_id;
END;
$$;
