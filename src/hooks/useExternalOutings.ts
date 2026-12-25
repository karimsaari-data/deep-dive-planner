import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { toPhotoThumbnail, type PaymentStatus } from "@/lib/externalOuting";

// Tables et RPC absentes des types auto-générés (types.ts non éditable à la main)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export interface ExternalProvider {
  id: string;
  name: string;
  contact_name: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  insurance_company: string | null;
  insurance_expiry: string | null;
  insurance_document_path: string | null;
  siret: string | null;
  is_active: boolean;
  /** Participation par adhérent proposée par défaut */
  member_price: number;
  /** Participants maximum par sortie, prestataire non compris (null : pas de limite) */
  max_participants: number | null;
  /** Vignette en data URI */
  photo: string | null;
  rates: ProviderRate[];
}

export interface ProviderRate {
  id: string;
  label: string;
  boat_cost: number;
}

export interface OutingProviderCost {
  rate_id: string | null;
  departure: string;
  boat_cost: number;
}

export type ExternalProviderInsert = Pick<ExternalProvider, "name"> &
  Partial<Pick<ExternalProvider, "contact_name" | "phone" | "email" | "website" | "insurance_company" | "insurance_expiry">>;

export interface ProviderContact {
  name: string;
  contact_name: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  photo: string | null;
}

/** Prestataires, inactifs compris (lecture réservée au staff et aux encadrants par RLS) */
export const useExternalProviders = (enabled = true) =>
  useQuery({
    queryKey: ["external-providers"],
    queryFn: async () => {
      const { data, error } = await db
        .from("external_providers")
        .select("id, name, contact_name, phone, email, website, insurance_company, insurance_expiry, insurance_document_path, siret, is_active, member_price, max_participants, photo, rates:external_provider_rates(id, label, boat_cost)")
        .order("name");
      if (error) throw error;
      return (data ?? []) as ExternalProvider[];
    },
    enabled,
  });

export const useCreateExternalProvider = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (provider: ExternalProviderInsert) => {
      const { data, error } = await db.from("external_providers").insert(provider).select("id, member_price").single();
      if (error) {
        throw error.code === "23505" ? new Error("Un prestataire porte déjà ce nom") : error;
      }
      return data as { id: string; member_price: number };
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["external-providers"] });
      toast.success("Prestataire ajouté");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Erreur lors de l'ajout du prestataire");
    },
  });
};

const DOCUMENTS_BUCKET = "provider-documents";

export type ProviderUpdate = Partial<
  Pick<ExternalProvider, "name" | "contact_name" | "phone" | "email" | "website" | "siret" | "insurance_company" | "insurance_expiry" | "is_active">
>;

/** Création ou modification d'une fiche, avec dépôt éventuel de l'attestation RC pro */
export const useSaveProvider = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, values, document, previousDocument }: {
      id?: string;
      values: ProviderUpdate;
      document?: File | null;
      previousDocument?: string | null;
    }) => {
      const table = db.from("external_providers");
      const { data, error } = id
        ? await table.update(values).eq("id", id).select("id").maybeSingle()
        : await table.insert(values).select("id").single();
      if (error) throw error.code === "23505" ? new Error("Un prestataire porte déjà ce nom") : error;
      if (!data) throw new Error("Vous n'êtes pas autorisé à modifier ce prestataire");
      if (!document) return;

      const failed = (message: string) => new Error(`Fiche enregistrée, mais pas l'attestation : ${message}`);
      if (document.size > 10 * 1024 * 1024) throw failed("fichier de plus de 10 Mo");
      const ext = document.name.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") || "pdf";
      const path = `${data.id}/rc-pro-${Date.now()}.${ext}`;
      const { error: uploadError } = await supabase.storage.from(DOCUMENTS_BUCKET).upload(path, document);
      if (uploadError) throw failed(uploadError.message);
      const { error: pathError } = await db
        .from("external_providers")
        .update({ insurance_document_path: path })
        .eq("id", data.id);
      if (pathError) throw failed(pathError.message);
      if (previousDocument) await supabase.storage.from(DOCUMENTS_BUCKET).remove([previousDocument]);
    },
    onSuccess: () => toast.success("Prestataire enregistré"),
    onError: (error: Error) => {
      toast.error(error.message || "Erreur lors de l'enregistrement du prestataire");
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["external-providers"] });
      queryClient.invalidateQueries({ queryKey: ["outing-provider-contact"] });
    },
  });
};

export const getInsuranceDocumentUrl = async (path: string): Promise<string> => {
  const { data, error } = await supabase.storage.from(DOCUMENTS_BUCKET).createSignedUrl(path, 60);
  if (error) throw error;
  return data.signedUrl;
};

export interface ProviderStats {
  past: number;
  upcoming: number;
  /** Coût du bateau et participations réglées des sorties réalisées */
  boatCost: number;
  collected: number;
  withoutCost: number;
}

/** Suivi des sorties confiées, par prestataire (administrateurs : toutes les réservations sont lisibles) */
export const useProviderStats = () =>
  useQuery({
    queryKey: ["external-providers", "stats"],
    queryFn: async () => {
      const { data, error } = await db
        .from("outings")
        .select("provider_id, date_time, price_per_person, cost:outing_provider_costs(boat_cost), reservations(payment_status)")
        .eq("is_external", true)
        .eq("is_deleted", false);
      if (error) throw error;

      const stats = new Map<string, ProviderStats>();
      for (const outing of data ?? []) {
        const s = stats.get(outing.provider_id) ?? { past: 0, upcoming: 0, boatCost: 0, collected: 0, withoutCost: 0 };
        if (new Date(outing.date_time) > new Date()) {
          s.upcoming += 1;
        } else {
          const cost = Array.isArray(outing.cost) ? outing.cost[0] : outing.cost;
          const paid = (outing.reservations ?? []).filter((r: { payment_status: string | null }) => r.payment_status === "regle").length;
          s.past += 1;
          s.boatCost += Number(cost?.boat_cost ?? 0);
          s.collected += paid * Number(outing.price_per_person ?? 0);
          if (!cost) s.withoutCost += 1;
        }
        stats.set(outing.provider_id, s);
      }
      return stats;
    },
  });

export interface ParticipantExportRow {
  last_name: string;
  first_name: string;
  phone: string | null;
  apnea_level: string | null;
  emergency_contact_name: string | null;
  emergency_contact_phone: string | null;
}

/** Inscrits confirmés d'une sortie prestataire (référent et administrateurs, contrôlé en base) */
export const fetchParticipantsExport = async (outingId: string): Promise<ParticipantExportRow[]> => {
  const { data, error } = await db.rpc("get_external_participants_export", { p_outing_id: outingId });
  if (error) throw error;
  return data ?? [];
};

/** Participation adhérent et tarifs bateau par départ (administrateurs et organisateurs) */
export const useSaveProviderRates = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ providerId, memberPrice, maxParticipants, rates, removedIds }: {
      providerId: string;
      memberPrice: number;
      maxParticipants: number | null;
      rates: { id?: string; label: string; boat_cost: number }[];
      removedIds: string[];
    }) => {
      const { data, error } = await db
        .from("external_providers")
        .update({ member_price: memberPrice, max_participants: maxParticipants })
        .eq("id", providerId)
        .select("id");
      if (error) throw error;
      if (!data?.length) throw new Error("Vous n'êtes pas autorisé à modifier les tarifs");

      if (removedIds.length) {
        const { error: deleteError } = await db.from("external_provider_rates").delete().in("id", removedIds);
        if (deleteError) throw deleteError;
      }
      for (const { id, ...rate } of rates) {
        const { error: rateError } = id
          ? await db.from("external_provider_rates").update(rate).eq("id", id)
          : await db.from("external_provider_rates").insert({ ...rate, provider_id: providerId });
        if (rateError) throw rateError.code === "23505" ? new Error("Deux départs portent le même nom") : rateError;
      }
    },
    onSuccess: () => toast.success("Tarifs enregistrés"),
    onError: (error: Error) => {
      toast.error(error.message || "Erreur lors de l'enregistrement des tarifs");
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["external-providers"] }),
  });
};

/** Photo du prestataire, affichée aux membres (administrateurs et organisateurs) */
export const useUpdateProviderPhoto = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ providerId, file }: { providerId: string; file: File | null }) => {
      const photo = file
        ? await toPhotoThumbnail(file).catch(() => {
            throw new Error("Image illisible : utilisez un fichier JPEG, PNG ou WebP");
          })
        : null;
      const { data, error } = await db.from("external_providers").update({ photo }).eq("id", providerId).select("id");
      if (error) throw error;
      if (!data?.length) throw new Error("Vous n'êtes pas autorisé à modifier la photo");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["external-providers"] });
      queryClient.invalidateQueries({ queryKey: ["outing-provider-contact"] });
      toast.success("Photo mise à jour");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Erreur lors de la mise à jour de la photo");
    },
  });
};

/** Coût du bateau retenu pour une sortie (référent, organisateurs et administrateurs) */
export const useOutingProviderCost = (outingId: string, enabled: boolean) =>
  useQuery({
    queryKey: ["outing-provider-cost", outingId],
    queryFn: async () => {
      const { data, error } = await db
        .from("outing_provider_costs")
        .select("rate_id, departure, boat_cost")
        .eq("outing_id", outingId)
        .maybeSingle();
      if (error) throw error;
      return (data ?? null) as OutingProviderCost | null;
    },
    enabled: enabled && !!outingId,
  });

/** Coordonnées du prestataire visibles des membres (sans SIRET ni assurance) */
export const useOutingProviderContact = (outingId: string, enabled: boolean) =>
  useQuery({
    queryKey: ["outing-provider-contact", outingId],
    queryFn: async () => {
      const { data, error } = await db.rpc("get_outing_provider_contact", { p_outing_id: outingId });
      if (error) throw error;
      return ((data ?? [])[0] ?? null) as ProviderContact | null;
    },
    enabled: enabled && !!outingId,
  });

/** Lien HelloAsso : null si absent ou si l'utilisateur n'y a pas droit (liste d'attente, non inscrit) */
export const useOutingPaymentLink = (outingId: string, enabled: boolean) =>
  useQuery({
    queryKey: ["outing-payment-link", outingId],
    queryFn: async () => {
      const { data, error } = await db
        .from("outing_payment_links")
        .select("helloasso_url")
        .eq("outing_id", outingId)
        .maybeSingle();
      if (error) throw error;
      return (data?.helloasso_url ?? null) as string | null;
    },
    enabled: enabled && !!outingId,
  });

export const useUpdatePaymentStatus = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ reservationId, status }: { reservationId: string; status: PaymentStatus }) => {
      const { data, error } = await db
        .from("reservations")
        .update({ payment_status: status })
        .eq("id", reservationId)
        .select("id");
      if (error) throw error;
      // Une mise à jour refusée par RLS ne renvoie pas d'erreur, seulement zéro ligne
      if (!data?.length) throw new Error("Vous n'êtes pas autorisé à modifier ce règlement");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["outing"] });
      toast.success("Règlement mis à jour");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Erreur lors de la mise à jour du règlement");
    },
  });
};
