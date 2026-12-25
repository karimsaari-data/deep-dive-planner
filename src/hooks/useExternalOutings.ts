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

/** Prestataires actifs (lecture réservée au staff et aux encadrants par RLS) */
export const useExternalProviders = (enabled = true) =>
  useQuery({
    queryKey: ["external-providers"],
    queryFn: async () => {
      const { data, error } = await db
        .from("external_providers")
        .select("id, name, contact_name, phone, email, website, insurance_company, insurance_expiry, is_active, member_price, max_participants, photo, rates:external_provider_rates(id, label, boat_cost)")
        .eq("is_active", true)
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
