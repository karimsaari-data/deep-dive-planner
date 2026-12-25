-- Nombre maximal de participants accepté par le prestataire (lui-même non compris)
ALTER TABLE public.external_providers
  ADD COLUMN max_participants integer CHECK (max_participants BETWEEN 1 AND 100);
COMMENT ON COLUMN public.external_providers.max_participants IS 'Participants maximum par sortie, prestataire non compris. NULL : pas de limite';

CREATE FUNCTION public.enforce_external_capacity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_max integer;
BEGIN
  IF NOT NEW.is_external OR NEW.provider_id IS NULL THEN
    RETURN NEW;
  END IF;
  -- Une sortie existante reste modifiable si la capacité du prestataire baisse ensuite
  IF TG_OP = 'UPDATE' THEN
    IF NEW.max_participants IS NOT DISTINCT FROM OLD.max_participants
       AND NEW.provider_id IS NOT DISTINCT FROM OLD.provider_id
       AND OLD.is_external THEN
      RETURN NEW;
    END IF;
  END IF;
  SELECT max_participants INTO v_max FROM external_providers WHERE id = NEW.provider_id;
  IF NEW.max_participants > v_max THEN
    RAISE EXCEPTION 'Ce prestataire accepte % participants au maximum.', v_max;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_enforce_external_capacity
  BEFORE INSERT OR UPDATE ON public.outings
  FOR EACH ROW EXECUTE FUNCTION public.enforce_external_capacity();
