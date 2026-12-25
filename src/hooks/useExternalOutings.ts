import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import type { PaymentStatus } from "@/lib/externalOuting";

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
}

export type ExternalProviderInsert = Pick<ExternalProvider, "name"> &
  Partial<Pick<ExternalProvider, "contact_name" | "phone" | "email" | "website" | "insurance_company" | "insurance_expiry">>;

export interface ProviderContact {
  name: string;
  contact_name: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
}

/** Prestataires actifs (lecture réservée au staff et aux encadrants par RLS) */
export const useExternalProviders = (enabled = true) =>
  useQuery({
    queryKey: ["external-providers"],
    queryFn: async () => {
      const { data, error } = await db
        .from("external_providers")
        .select("id, name, contact_name, phone, email, website, insurance_company, insurance_expiry, is_active")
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
      const { data, error } = await db.from("external_providers").insert(provider).select("id").single();
      if (error) {
        throw error.code === "23505" ? new Error("Un prestataire porte déjà ce nom") : error;
      }
      return data as { id: string };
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
