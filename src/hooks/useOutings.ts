import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "sonner";
import { celebrate } from "@/lib/confetti";
import { EXTERNAL_TERMS_VERSION, type PaymentStatus, type toExternalColumns } from "@/lib/externalOuting";

export type OutingType = "Fosse" | "Mer" | "Piscine" | "Étang" | "Dépollution";
export type BookingStatus = "confirmé" | "annulé" | "en_attente";
export type CarpoolOption = "none" | "driver" | "passenger";

const DOSSIER_INCOMPLETE_MESSAGE =
  "Votre dossier de la saison n'est pas complet (cotisation, certificat médical, charte des palanquées, assurance FSGT) — contactez l'administration pour pouvoir réserver une sortie.";

const LICENSE_REQUIRED_MESSAGE =
  "Votre licence n'est pas active (fichier non déposé ou date de validité dépassée) — déposez-la depuis votre profil, rubrique « Ma licence », pour pouvoir vous inscrire.";

// Refus RLS (42501) : distingue licence inactive et dossier saison incomplet.
const registrationBlockedError = async (userId: string): Promise<Error> => {
  // RPC absente des types auto-générés (types.ts non éditable à la main)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: hasLicense } = await (supabase.rpc as any)("has_active_license", { _user_id: userId });
  return new Error(hasLicense === false ? LICENSE_REQUIRED_MESSAGE : DOSSIER_INCOMPLETE_MESSAGE);
};

export interface Reservation {
  id: string;
  user_id: string;
  outing_id?: string;
  status: BookingStatus;
  cancelled_at: string | null;
  carpool_option: CarpoolOption;
  carpool_seats: number;
  is_present: boolean | null;
  group_number: number | null;
  created_at: string;
  /** Sorties prestataire : null tant que le participant n'a pas accepté l'avertissement */
  external_terms_accepted_at?: string | null;
  payment_status?: PaymentStatus | null;
  profile?: {
    first_name: string;
    last_name: string;
    email: string;
    apnea_level: string | null;
    avatar_url: string | null;
    member_status: string | null;
  };
}

export interface CoInstructor {
  user_id: string;
  profile: {
    first_name: string;
    last_name: string;
    apnea_level: string | null;
    avatar_url: string | null;
  } | null;
}

export interface Outing {
  id: string;
  title: string;
  description: string | null;
  date_time: string;
  end_date: string | null;
  location: string;
  location_id: string | null;
  organizer_id: string | null;
  outing_type: OutingType;
  max_participants: number;
  session_report: string | null;
  cover_image_url: string | null;
  water_entry_time: string | null;
  water_exit_time: string | null;
  created_at: string;
  is_deleted?: boolean;
  is_archived?: boolean;
  is_staff_only?: boolean;
  is_invite_only?: boolean;
  is_poss_locked?: boolean;
  poss_path?: string | null;
  poss_generated_at?: string | null;
  dive_mode?: "boat" | "shore" | null;
  boat_id?: string | null;
  /** Sortie organisée et encadrée par un prestataire externe */
  is_external?: boolean;
  provider_id?: string | null;
  provider_name?: string | null;
  price_per_person?: number | null;
  payment_deadline?: string | null;
  cancellation_deadline?: string | null;
  external_conditions?: string | null;
  confirmed_count?: number; // Real count from SECURITY DEFINER function
  waitlist_count?: number; // Real waitlist count from SECURITY DEFINER function
  co_instructors?: CoInstructor[];
  organizer?: {
    first_name: string;
    last_name: string;
    apnea_level: string | null;
  } | null;
  organizer_max_depth_eaa?: number | null;
  organizer_max_depth_eao?: number | null;
  organizer_max_participants?: number | null;
  organizer_level_name?: string | null;
  location_details?: {
    id: string;
    name: string;
    address: string | null;
    maps_url: string | null;
    latitude: number | null;
    longitude: number | null;
    satellite_map_url?: string | null;
    bathymetric_map_url?: string | null;
  } | null;
  boat?: {
    id: string;
    name: string;
    registration_number: string | null;
    pilot_name: string | null;
    pilot_phone: string | null;
    oxygen_location: string | null;
    home_port: string | null;
  } | null;
  reservations?: Reservation[];
}

// Résout le niveau d'apnée courant (saison en cours) d'un ensemble d'utilisateurs
// via membership_yearly_status (source de vérité, dernier niveau renseigné jusqu'à la saison
// en cours), avec repli sur profiles.apnea_level.
export async function resolveCurrentSeasonApneaLevels(
  userIds: (string | null | undefined)[]
): Promise<Map<string, string | null>> {
  const uniqueIds = [...new Set(userIds.filter((id): id is string => !!id))];
  const result = new Map<string, string | null>();
  if (uniqueIds.length === 0) return result;

  const currentSeasonYear = new Date().getMonth() >= 8
    ? new Date().getFullYear() + 1
    : new Date().getFullYear();

  const { data: profileRows } = await supabase
    .from("profiles")
    .select("id, email, apnea_level")
    .in("id", uniqueIds);

  const emailByUserId = new Map((profileRows || []).map((p: any) => [p.id, p.email?.toLowerCase()]));
  const fallbackLevelByUserId = new Map((profileRows || []).map((p: any) => [p.id, p.apnea_level]));
  const emails = [...emailByUserId.values()].filter(Boolean);

  const { data: dirMembers } = emails.length
    ? await supabase.from("club_members_directory").select("id, email").in("email", emails)
    : { data: [] };
  const dirIdByEmail = new Map((dirMembers || []).map((d: any) => [d.email.toLowerCase(), d.id]));

  const memberIds = [...dirIdByEmail.values()];
  const { data: seasonLevels } = memberIds.length
    ? await supabase
        .from("membership_yearly_status")
        .select("member_id, apnea_level, season_year")
        .lte("season_year", currentSeasonYear)
        .not("apnea_level", "is", null)
        .in("member_id", memberIds)
        .order("season_year", { ascending: false })
    : { data: [] };
  // Niveau le plus récent renseigné : une saison renouvelée dont le niveau est
  // encore vide ne doit pas masquer le niveau de la saison précédente.
  const levelByMemberId = new Map<string, string>();
  for (const s of (seasonLevels || []) as any[]) {
    if (!levelByMemberId.has(s.member_id)) levelByMemberId.set(s.member_id, s.apnea_level);
  }

  for (const userId of uniqueIds) {
    const email = emailByUserId.get(userId);
    const memberId = email ? dirIdByEmail.get(email) : null;
    const seasonLevel = memberId ? levelByMemberId.get(memberId) : null;
    result.set(userId, seasonLevel ?? fallbackLevelByUserId.get(userId) ?? null);
  }
  return result;
}

export const useOutings = (typeFilter?: OutingType | null, includePastUnarchived = false) => {
  return useQuery({
    queryKey: ["outings", typeFilter, includePastUnarchived],
    queryFn: async () => {
      const now = new Date();
      
      let query = supabase
        .from("outings")
        .select(`
          *,
          organizer:profiles!outings_organizer_id_fkey(first_name, last_name, apnea_level),
          location_details:locations(id, name, address, maps_url, latitude, longitude, photo_url, max_depth),
          co_instructors:outing_co_instructors(user_id, profile:profiles(first_name, last_name)),
          reservations(id, user_id, status, carpool_option, carpool_seats, cancelled_at, is_present, created_at, external_terms_accepted_at, payment_status, profile:profiles(first_name, last_name, avatar_url))
        `)
        .eq("is_deleted", false)
        .order("date_time", { ascending: true });

      if (typeFilter) {
        query = query.eq("outing_type", typeFilter);
      }

      const { data, error } = await query;

      if (error) throw error;
      
      const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      const upcomingOutings = data?.filter(outing => {
        const endDate = outing.end_date ? new Date(outing.end_date) : new Date(outing.date_time);
        if (includePastUnarchived) {
          const recentPastUnarchived = endDate <= now && endDate >= sevenDaysAgo && outing.is_archived !== true;
          return endDate > now || recentPastUnarchived;
        }
        return endDate > now;
      }) ?? [];

      // Niveau d'apnée courant (saison en cours) de chaque organisateur, résolu en une passe
      const organizerLevels = await resolveCurrentSeasonApneaLevels(
        upcomingOutings.map((o) => o.organizer_id)
      );

      // Fetch real confirmed counts and organizer max depths
      const outingsWithCounts = await Promise.all(
        upcomingOutings.map(async (outing) => {
          const { data: countData } = await supabase
            .rpc('get_outing_confirmed_count', { outing_uuid: outing.id });

          const { data: waitlistData } = await supabase
            .rpc('get_outing_waitlist_count', { outing_uuid: outing.id });

          // Fetch organizer max depths and max participants if organizer has apnea_level
          let maxDepthEaa = null;
          let maxDepthEao = null;
          let maxParticipants = null;
          let levelName = null;

          const organizerLevel = outing.organizer_id ? organizerLevels.get(outing.organizer_id) : null;
          if (organizerLevel) {
            const { data: levelData } = await supabase
              .from('apnea_levels')
              .select('name, profondeur_max_eaa, profondeur_max_eao, max_participants_encadrement')
              .eq('code', organizerLevel)
              .maybeSingle();

            if (levelData) {
              maxDepthEaa = levelData.profondeur_max_eaa;
              maxDepthEao = levelData.profondeur_max_eao;
              maxParticipants = levelData.max_participants_encadrement;
              levelName = levelData.name;
            }
          }

          return {
            ...outing,
            organizer: outing.organizer ? { ...outing.organizer, apnea_level: organizerLevel } : outing.organizer,
            confirmed_count: countData ?? 0,
            waitlist_count: waitlistData ?? 0,
            organizer_max_depth_eaa: maxDepthEaa,
            organizer_max_depth_eao: maxDepthEao,
            organizer_max_participants: maxParticipants,
            organizer_level_name: levelName,
          };
        })
      );

      return outingsWithCounts as Outing[];
    },
  });
};

export const useOuting = (outingId: string) => {
  const { user } = useAuth();

  return useQuery({
    queryKey: ["outing", outingId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("outings")
        .select(`
          *,
          organizer:profiles!outings_organizer_id_fkey(first_name, last_name, apnea_level),
          location_details:locations(id, name, address, maps_url, latitude, longitude, photo_url, max_depth, satellite_map_url, bathymetric_map_url),
          boat:boats(id, name, registration_number, pilot_name, pilot_phone, oxygen_location, home_port),
          co_instructors:outing_co_instructors(user_id, profile:profiles(first_name, last_name, apnea_level, avatar_url)),
          reservations(
            id,
            user_id,
            status,
            carpool_option,
            carpool_seats,
            cancelled_at,
            is_present,
            group_number,
            created_at,
            external_terms_accepted_at,
            payment_status,
            profile:profiles(first_name, last_name, email, apnea_level, avatar_url, member_status)
          )
        `)
        .eq("id", outingId)
        .eq("is_deleted", false)
        .maybeSingle();

      if (error) throw error;

      // Résout le niveau d'apnée courant (saison en cours) des réservataires et de l'organisateur en une passe
      const seasonLevels = await resolveCurrentSeasonApneaLevels([
        ...(data?.reservations?.map((r: any) => r.user_id) ?? []),
        data?.organizer_id,
      ]);

      for (const r of (data?.reservations as any[]) ?? []) {
        const seasonLevel = seasonLevels.get(r.user_id);
        if (seasonLevel && r.profile) {
          r.profile.apnea_level = seasonLevel;
        }
      }

      // Fetch organizer max depths and max participants if organizer has apnea_level
      const organizerLevel = data?.organizer_id ? seasonLevels.get(data.organizer_id) : null;
      if (data && organizerLevel) {
        data.organizer = data.organizer ? { ...data.organizer, apnea_level: organizerLevel } : data.organizer;

        const { data: levelData } = await supabase
          .from('apnea_levels')
          .select('name, profondeur_max_eaa, profondeur_max_eao, max_participants_encadrement')
          .eq('code', organizerLevel)
          .maybeSingle();

        if (levelData) {
          (data as any).organizer_max_depth_eaa = levelData.profondeur_max_eaa;
          (data as any).organizer_max_depth_eao = levelData.profondeur_max_eao;
          (data as any).organizer_max_participants = levelData.max_participants_encadrement;
          (data as any).organizer_level_name = levelData.name;
        }
      }

      return data as Outing | null;
    },
    enabled: !!outingId && !!user,
  });
};

export interface OutingParticipant {
  id: string;
  first_name: string;
  last_name: string;
  avatar_url: string | null;
  member_status: string | null;
  status?: BookingStatus;
  created_at?: string;
  group_number?: number | null;
}

export const useMyReservations = () => {
  const { user } = useAuth();

  return useQuery({
    queryKey: ["my-reservations", user?.id],
    queryFn: async () => {
      if (!user) return [];

      const { data, error } = await supabase
        .from("reservations")
        .select(`
          *,
          outing:outings(
            *,
            organizer:profiles!outings_organizer_id_fkey(first_name, last_name),
            location_details:locations(id, name, address, maps_url),
            co_instructors:outing_co_instructors(user_id, profile:profiles(first_name, last_name, avatar_url))
          )
        `)
        .eq("user_id", user.id)
        .neq("status", "annulé")
        .order("created_at", { ascending: false });

      if (error) throw error;
      
      // Filter out reservations for deleted outings
      const filteredReservations = data?.filter(r => r.outing && !r.outing.is_deleted) ?? [];
      
      // Fetch participants for each outing using SECURITY DEFINER function
      const reservationsWithParticipants = await Promise.all(
        filteredReservations.map(async (reservation) => {
          const { data: participants } = await supabase
            .rpc('get_outing_participants', { outing_uuid: reservation.outing_id });
          
          return {
            ...reservation,
            participants: (participants ?? []) as OutingParticipant[],
          };
        })
      );
      
      return reservationsWithParticipants;
    },
    enabled: !!user,
  });
};

export const useCreateReservation = () => {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async ({
      outingId,
      carpoolOption = "none",
      carpoolSeats = 0,
      externalTermsAccepted = false,
    }: {
      outingId: string;
      carpoolOption?: CarpoolOption;
      carpoolSeats?: number;
      /** Obligatoire pour une sortie prestataire (contrôlé aussi en base) */
      externalTermsAccepted?: boolean;
    }) => {
      if (!user) throw new Error("Non connecté");

      // Check if user already has a reservation (including cancelled ones)
      const { data: existingRow } = await supabase
        .from("reservations")
        .select("*")
        .eq("outing_id", outingId)
        .eq("user_id", user.id)
        .maybeSingle();
      const existingReservation = existingRow as unknown as Reservation | null;

      // Check current confirmed count
      const { data: outingRow } = await supabase
        .from("outings")
        .select("*")
        .eq("id", outingId)
        .single();
      const outing = outingRow as unknown as Outing | null;
      const isExternal = outing?.is_external === true;

      if (isExternal && !externalTermsAccepted) {
        throw new Error("Vous devez accepter l'avertissement « sortie prestataire » pour vous inscrire.");
      }
      const externalTerms = isExternal
        ? { external_terms_accepted_at: new Date().toISOString(), external_terms_version: EXTERNAL_TERMS_VERSION }
        : {};

      if (outing?.is_invite_only && outing.organizer_id !== user.id && !existingReservation) {
        throw new Error("Cette sortie est sur invitation uniquement");
      }

      const { count } = await supabase
        .from("reservations")
        .select("*", { count: "exact", head: true })
        .eq("outing_id", outingId)
        .eq("status", "confirmé");

      const isFull = (count ?? 0) >= (outing?.max_participants ?? 0);
      // Sortie prestataire : la base place elle-même en liste d'attente si c'est complet
      const newStatus = isFull && !isExternal ? "en_attente" : "confirmé";
      // Participant ajouté par le référent, qui n'a pas encore accepté l'avertissement
      const isPendingAcceptance =
        isExternal && existingReservation?.status === "en_attente" && !existingReservation.external_terms_accepted_at;

      if (existingReservation) {
        // User has an existing reservation - reactivate it
        if (existingReservation.status === "confirmé") {
          throw new Error("Vous êtes déjà inscrit à cette sortie");
        }
        if (existingReservation.status === "en_attente" && !isPendingAcceptance) {
          throw new Error("Vous êtes déjà sur liste d'attente");
        }
        
        // Reactivate cancelled reservation
        const { error } = await supabase
          .from("reservations")
          .update({
            status: newStatus,
            cancelled_at: null,
            carpool_option: carpoolOption,
            carpool_seats: carpoolSeats,
            ...externalTerms,
          } as never)
          .eq("id", existingReservation.id);

        if (error) throw error.code === "42501" ? await registrationBlockedError(user.id) : error;
      } else {
        // Create new reservation
        const { error } = await supabase.from("reservations").insert({
          outing_id: outingId,
          user_id: user.id,
          status: newStatus,
          carpool_option: carpoolOption,
          carpool_seats: carpoolSeats,
          ...externalTerms,
        } as never);

        if (error) throw error.code === "42501" ? await registrationBlockedError(user.id) : error;
      }

      // Un membre ne voit que sa propre réservation : le décompte ci-dessus peut être
      // incomplet. Le statut final est celui retenu par la base.
      const { data: finalReservation } = await supabase
        .from("reservations")
        .select("status")
        .eq("outing_id", outingId)
        .eq("user_id", user.id)
        .maybeSingle();
      const waitlisted = (finalReservation?.status ?? newStatus) === "en_attente";

      // Send confirmation email in background
      supabase.functions.invoke("send-reservation-confirmation", {
        body: { outingId, type: waitlisted ? "waitlist" : "registration" },
      }).catch(err => console.error("Error sending confirmation email:", err));

      return { waitlisted, toPay: isExternal && Number(outing?.price_per_person ?? 0) > 0 };
    },
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ["outings"] });
      queryClient.invalidateQueries({ queryKey: ["my-reservations"] });
      queryClient.invalidateQueries({ queryKey: ["outing"] });
      queryClient.invalidateQueries({ queryKey: ["outing-participants"] });
      queryClient.invalidateQueries({ queryKey: ["outing-payment-link"] });
      if (result?.waitlisted) {
        toast.info("Vous êtes sur liste d'attente");
      } else {
        toast.success("Inscription confirmée !", {
          description: result?.toPay ? "Pensez à régler votre place depuis la page de la sortie." : undefined,
        });
        celebrate();
      }
    },
    onError: (error: Error) => {
      toast.error(error.message || "Erreur lors de l'inscription");
    },
  });
};

export const useCancelReservation = () => {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async (outingId: string) => {
      if (!user) throw new Error("Non connecté");

      const { error } = await supabase
        .from("reservations")
        .update({
          status: "annulé",
          cancelled_at: new Date().toISOString(),
        })
        .eq("outing_id", outingId)
        .eq("user_id", user.id);

      if (error) throw error;

      // Send cancellation email in background
      supabase.functions.invoke("send-reservation-confirmation", {
        body: { outingId, type: "cancellation" },
      }).catch(err => console.error("Error sending cancellation email:", err));
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["outings"] });
      queryClient.invalidateQueries({ queryKey: ["my-reservations"] });
      queryClient.invalidateQueries({ queryKey: ["outing"] });
      queryClient.invalidateQueries({ queryKey: ["outing-participants"] });
      toast.success("Inscription annulée");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Erreur lors de l'annulation");
    },
  });
};

export const useUpdateReservationCarpool = () => {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async ({
      outingId,
      carpoolOption,
      carpoolSeats,
    }: {
      outingId: string;
      carpoolOption: CarpoolOption;
      carpoolSeats: number;
    }) => {
      if (!user) throw new Error("Non connecté");

      const { error } = await supabase
        .from("reservations")
        .update({
          carpool_option: carpoolOption,
          carpool_seats: carpoolSeats,
        })
        .eq("outing_id", outingId)
        .eq("user_id", user.id);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["outings"] });
      queryClient.invalidateQueries({ queryKey: ["outing"] });
      queryClient.invalidateQueries({ queryKey: ["my-reservations"] });
      queryClient.invalidateQueries({ queryKey: ["outing-participants"] });
      toast.success("Covoiturage mis à jour");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Erreur lors de la mise à jour du covoiturage");
    },
  });
};

export const useUpdateReservationPresence = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      reservationId,
      isPresent,
    }: {
      reservationId: string;
      isPresent: boolean;
    }) => {
      const { error } = await supabase
        .from("reservations")
        .update({ is_present: isPresent })
        .eq("id", reservationId);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["outing"] });
      queryClient.invalidateQueries({ queryKey: ["participants-emergency"] });
      toast.success("Présence mise à jour");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Erreur lors de la mise à jour");
    },
  });
};

export const useSetReservationGroup = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      reservationId,
      groupNumber,
    }: {
      reservationId: string;
      groupNumber: number | null;
    }) => {
      const { error } = await supabase.rpc("set_reservation_group", {
        p_reservation_id: reservationId,
        p_group_number: groupNumber,
      });

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["outing"] });
      queryClient.invalidateQueries({ queryKey: ["my-reservations"] });
    },
    onError: (error: Error) => {
      toast.error(error.message || "Erreur lors de l'affectation du groupe");
    },
  });
};

export const useUpdateAllPresence = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ reservationIds, isPresent }: { reservationIds: string[]; isPresent: boolean }) => {
      if (reservationIds.length === 0) return;
      const { error } = await supabase
        .from("reservations")
        .update({ is_present: isPresent })
        .in("id", reservationIds);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["outing"] });
      queryClient.invalidateQueries({ queryKey: ["participants-emergency"] });
      toast.success("Présences mises à jour");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Erreur lors de la mise à jour");
    },
  });
};

export const useUpdateSessionReport = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      outingId,
      sessionReport,
    }: {
      outingId: string;
      sessionReport: string;
    }) => {
      const { error } = await supabase
        .from("outings")
        .update({ session_report: sessionReport })
        .eq("id", outingId);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["outing"] });
      queryClient.invalidateQueries({ queryKey: ["outings"] });
      toast.success("Compte-rendu enregistré");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Erreur lors de l'enregistrement");
    },
  });
};

export const useCreateOuting = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (outing: {
      title: string;
      description?: string;
      date_time: string;
      end_date?: string;
      water_entry_time?: string;
      water_exit_time?: string;
      location: string;
      location_id?: string;
      outing_type: OutingType;
      max_participants: number;
      organizer_id?: string;
      is_staff_only?: boolean;
      is_invite_only?: boolean;
      participant_ids?: string[];
      carpool_option?: CarpoolOption;
      carpool_seats?: number;
      dive_mode?: "boat" | "shore";
      boat_id?: string;
      cover_image_url?: string | null;
      /** Sortie confiée à un prestataire : le créateur est référent club, sans inscription d'office */
      external?: ReturnType<typeof toExternalColumns> & { helloasso_url: string | null; rate_id: string | null };
    }) => {
      if (!outing.organizer_id) throw new Error("Utilisateur non connecté");

      if (outing.external) {
        const { helloasso_url, ...externalColumns } = outing.external;
        // RPC absente des types générés (types.ts non éditable à la main)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data, error } = await (supabase.rpc as any)("create_external_outing", {
          p_outing: {
            title: outing.title,
            description: outing.description ?? null,
            date_time: outing.date_time,
            end_date: outing.end_date ?? null,
            water_entry_time: outing.water_entry_time ?? null,
            water_exit_time: outing.water_exit_time ?? null,
            location: outing.location,
            location_id: outing.location_id ?? null,
            outing_type: outing.outing_type,
            max_participants: outing.max_participants,
            is_staff_only: outing.is_staff_only ?? false,
            dive_mode: outing.dive_mode ?? null,
            cover_image_url: outing.cover_image_url ?? null,
            ...externalColumns,
          },
          p_helloasso_url: helloasso_url,
        });
        if (error) throw error;
        return { id: data as string };
      }

      const { data: outingId, error } = await supabase.rpc(
        "create_outing_with_organizer",
        {
          p_title: outing.title,
          p_description: outing.description ?? null,
          p_date_time: outing.date_time,
          p_end_date: outing.end_date ?? null,
          p_water_entry_time: outing.water_entry_time ?? null,
          p_water_exit_time: outing.water_exit_time ?? null,
          p_location: outing.location,
          p_location_id: outing.location_id ?? null,
          p_outing_type: outing.outing_type,
          p_max_participants: outing.max_participants,
          p_organizer_id: outing.organizer_id,
          p_is_staff_only: outing.is_staff_only ?? false,
          p_is_invite_only: outing.is_invite_only ?? false,
          p_participant_ids: outing.participant_ids ?? null,
          p_carpool_option: outing.carpool_option ?? "none",
          p_carpool_seats: outing.carpool_seats ?? 1,
          p_dive_mode: outing.dive_mode ?? null,
          p_boat_id: outing.boat_id ?? null,
        }
      );

      if (error) throw error;

      return { id: outingId as string };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["outings"] });
      queryClient.invalidateQueries({ queryKey: ["my-reservations"] });
      toast.success("Sortie créée avec succès !");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Erreur lors de la création");
    },
  });
};

export const useCancelOuting = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ outingId, reason }: { outingId: string; reason?: string }) => {
      // Call the edge function to cancel and notify participants
      const { error: notifyError } = await supabase.functions.invoke("send-outing-notification", {
        body: { outingId, type: "cancellation", reason },
      });

      if (notifyError) {
        console.error("Error sending notifications:", notifyError);
      }

      // Soft delete the outing (mark as deleted for stats)
      const { error: deleteError } = await supabase
        .from("outings")
        .update({ is_deleted: true })
        .eq("id", outingId);

      if (deleteError) throw deleteError;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["outings"] });
      queryClient.invalidateQueries({ queryKey: ["outing"] });
      toast.success("Sortie annulée et participants notifiés");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Erreur lors de l'annulation");
    },
  });
};

export const useAdminRemoveReservation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ outingId, userId, message }: { outingId: string; userId: string; message?: string }) => {
      const { error } = await supabase.functions.invoke("send-outing-notification", {
        body: { outingId, type: "removal", targetUserId: userId, reason: message },
      });

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["outings"] });
      queryClient.invalidateQueries({ queryKey: ["outing"] });
      toast.success("Participant retiré et notifié par email");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Erreur lors du retrait du participant");
    },
  });
};

export const useAdminAddParticipant = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ outingId, userId, isExternal }: { outingId: string; userId: string; isExternal?: boolean }) => {
      // RPC absente des types générés (types.ts non éditable à la main)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await supabase.rpc("admin_add_participant" as any, {
        p_outing_id: outingId,
        p_user_id: userId,
      });

      if (error) throw error;

      if (isExternal) {
        // Personne n'accepte l'avertissement à sa place : on prévient le membre
        const { error: notifyError } = await supabase.functions.invoke("send-outing-notification", {
          body: { outingId, type: "external_acceptance", targetUserId: userId },
        });
        return notifyError ? "acceptance_not_notified" : "acceptance_pending";
      }
      return data as unknown as string;
    },
    onSuccess: (status) => {
      queryClient.invalidateQueries({ queryKey: ["outings"] });
      queryClient.invalidateQueries({ queryKey: ["outing"] });
      if (status === "acceptance_pending") {
        toast.success("Participant ajouté : sa place sera confirmée quand il aura accepté l'avertissement (e-mail envoyé)");
      } else if (status === "acceptance_not_notified") {
        toast.warning("Participant ajouté, mais l'e-mail n'est pas parti : prévenez-le qu'il doit accepter l'avertissement sur la page de la sortie");
      } else if (status === "en_attente") {
        toast.warning("Sortie complète : participant placé en liste d'attente");
      } else {
        toast.success("Participant ajouté");
      }
    },
    onError: (error: Error) => {
      toast.error(error.message || "Erreur lors de l'ajout du participant");
    },
  });
};

export const useDeleteOuting = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (outingId: string) => {
      const { error } = await supabase
        .from("outings")
        .update({ is_deleted: true })
        .eq("id", outingId);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["outings"] });
      toast.success("Sortie supprimée");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Erreur lors de la suppression");
    },
  });
};

export const useUpdateOuting = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      outingId,
      helloasso_url,
      provider_cost,
      ...updates
    }: {
      outingId: string;
      title?: string;
      description?: string | null;
      date_time?: string;
      end_date?: string | null;
      water_entry_time?: string | null;
      water_exit_time?: string | null;
      location?: string;
      location_id?: string | null;
      outing_type?: OutingType;
      max_participants?: number;
      cover_image_url?: string | null;
      provider_id?: string;
      price_per_person?: number | null;
      payment_deadline?: string | null;
      cancellation_deadline?: string | null;
      external_conditions?: string | null;
      /** undefined : lien inchangé ; null : lien supprimé */
      helloasso_url?: string | null;
      /** Tarif bateau. undefined : inchangé ; null : retiré */
      provider_cost?: { rate_id: string; departure: string; boat_cost: number } | null;
    }) => {
      const { error } = await supabase
        .from("outings")
        .update(updates as never)
        .eq("id", outingId);

      if (error) throw error;

      if (helloasso_url !== undefined) {
        // Table absente des types générés (types.ts non éditable à la main)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const links = (supabase as any).from("outing_payment_links");
        const { error: linkError } = helloasso_url
          ? await links.upsert({ outing_id: outingId, helloasso_url })
          : await links.delete().eq("outing_id", outingId);
        if (linkError) throw new Error("Sortie enregistrée, mais pas le lien HelloAsso : " + linkError.message);
      }

      if (provider_cost !== undefined) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const costs = (supabase as any).from("outing_provider_costs");
        const { error: costError } = provider_cost
          ? await costs.upsert({ outing_id: outingId, ...provider_cost })
          : await costs.delete().eq("outing_id", outingId);
        if (costError) throw new Error("Sortie enregistrée, mais pas le tarif du bateau : " + costError.message);
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["outings"] });
      queryClient.invalidateQueries({ queryKey: ["outing"] });
      queryClient.invalidateQueries({ queryKey: ["outing-payment-link"] });
      queryClient.invalidateQueries({ queryKey: ["outing-provider-contact"] });
      queryClient.invalidateQueries({ queryKey: ["outing-provider-cost"] });
      toast.success("Sortie mise à jour");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Erreur lors de la mise à jour");
    },
  });
};

export const useArchiveOuting = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (outingId: string) => {
      const { error } = await supabase
        .from("outings")
        .update({ is_archived: true })
        .eq("id", outingId);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["outings"] });
      queryClient.invalidateQueries({ queryKey: ["outing"] });
      queryClient.invalidateQueries({ queryKey: ["profile-outings-count"] });
      queryClient.invalidateQueries({ queryKey: ["member-presences"] });
      toast.success("Sortie validée et archivée");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Erreur lors de l'archivage");
    },
  });
};

export const useLockPOSS = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (outingId: string) => {
      const { error } = await supabase
        .from("outings")
        .update({ is_poss_locked: true })
        .eq("id", outingId);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["outings"] });
      queryClient.invalidateQueries({ queryKey: ["outing"] });
      toast.success("POSS verrouillé - Inscriptions closes");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Erreur lors du verrouillage");
    },
  });
};

export const useUnlockPOSS = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (outingId: string) => {
      const { error } = await supabase
        .from("outings")
        .update({ is_poss_locked: false })
        .eq("id", outingId);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["outings"] });
      queryClient.invalidateQueries({ queryKey: ["outing"] });
      toast.success("POSS déverrouillé - Inscriptions réouvertes");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Erreur lors du déverrouillage");
    },
  });
};

export const useCoInstructedOutings = () => {
  const { user } = useAuth();

  return useQuery({
    queryKey: ["co-instructed-outings", user?.id],
    queryFn: async () => {
      if (!user) return [];

      const { data, error } = await supabase
        .from("outing_co_instructors")
        .select(`
          outing:outings(
            *,
            organizer:profiles!outings_organizer_id_fkey(first_name, last_name, apnea_level),
            location_details:locations(id, name, address, maps_url),
            co_instructors:outing_co_instructors(user_id, profile:profiles(first_name, last_name)),
            reservations(id, user_id, status, carpool_option, carpool_seats, cancelled_at, is_present, created_at)
          )
        `)
        .eq("user_id", user.id);

      if (error) throw error;

      const now = new Date();
      const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      const outings = (data || [])
        .map((d) => d.outing)
        .filter((o): o is NonNullable<typeof o> => !!o && !o.is_deleted)
        .filter((o) => {
          const endDate = o.end_date ? new Date(o.end_date) : new Date(o.date_time);
          const recentPastUnarchived = endDate <= now && endDate >= sevenDaysAgo && o.is_archived !== true;
          return endDate > now || recentPastUnarchived;
        });

      const organizerLevels = await resolveCurrentSeasonApneaLevels(
        outings.map((o) => o.organizer_id)
      );

      const outingsWithCounts = await Promise.all(
        outings.map(async (outing) => {
          const { data: countData } = await supabase
            .rpc("get_outing_confirmed_count", { outing_uuid: outing.id });

          let maxDepthEaa = null;
          let maxDepthEao = null;
          let maxParticipants = null;
          let levelName = null;

          const organizerLevel = outing.organizer_id ? organizerLevels.get(outing.organizer_id) : null;
          if (organizerLevel) {
            const { data: levelData } = await supabase
              .from("apnea_levels")
              .select("name, profondeur_max_eaa, profondeur_max_eao, max_participants_encadrement")
              .eq("code", organizerLevel)
              .maybeSingle();

            if (levelData) {
              maxDepthEaa = levelData.profondeur_max_eaa;
              maxDepthEao = levelData.profondeur_max_eao;
              maxParticipants = levelData.max_participants_encadrement;
              levelName = levelData.name;
            }
          }

          return {
            ...outing,
            organizer: outing.organizer ? { ...outing.organizer, apnea_level: organizerLevel } : outing.organizer,
            confirmed_count: countData ?? 0,
            organizer_max_depth_eaa: maxDepthEaa,
            organizer_max_depth_eao: maxDepthEao,
            organizer_max_participants: maxParticipants,
            organizer_level_name: levelName,
          };
        })
      );

      return outingsWithCounts as Outing[];
    },
    enabled: !!user,
  });
};

// max_participants recalculated automatically by DB trigger trg_recalculate_max_participants
// on INSERT/DELETE in outing_co_instructors (uses membership_yearly_status as source)

export const useAddCoInstructor = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ outingId, userId }: { outingId: string; userId: string }) => {
      const { error } = await supabase
        .from("outing_co_instructors")
        .insert({ outing_id: outingId, user_id: userId });
      if (error) throw error;
      // Auto-confirm co-instructor as participant (upsert to avoid duplicate)
      await supabase.from("reservations").upsert(
        { outing_id: outingId, user_id: userId, status: "confirmé" },
        { onConflict: "outing_id,user_id", ignoreDuplicates: false }
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["outing"] });
      queryClient.invalidateQueries({ queryKey: ["outings"] });
      queryClient.invalidateQueries({ queryKey: ["co-instructed-outings"] });
      toast.success("Co-encadrant ajouté");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Erreur lors de l'ajout");
    },
  });
};

export const useRemoveCoInstructor = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ outingId, userId }: { outingId: string; userId: string }) => {
      const { error } = await supabase
        .from("outing_co_instructors")
        .delete()
        .eq("outing_id", outingId)
        .eq("user_id", userId);
      if (error) throw error;
      // Cancel the auto-confirmed reservation when co-instructor is removed
      await supabase
        .from("reservations")
        .update({ status: "annulé", cancelled_at: new Date().toISOString() })
        .eq("outing_id", outingId)
        .eq("user_id", userId)
        .eq("status", "confirmé");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["outing"] });
      queryClient.invalidateQueries({ queryKey: ["outings"] });
      queryClient.invalidateQueries({ queryKey: ["co-instructed-outings"] });
      toast.success("Co-encadrant retiré");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Erreur lors de la suppression");
    },
  });
};
