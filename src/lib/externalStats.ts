import { supabase } from "@/integrations/supabase/client";

export interface ExternalYearStats {
  /** Sorties prestataire passées de l'année */
  outings: number;
  /** Présences pointées cumulées */
  participations: number;
  /** Sorties passées sans aucune présence pointée : participations incomplètes */
  withoutAttendance: number;
}

interface Row {
  reservations: { status: string; is_present: boolean | null }[];
  historical_outing_participants: { member_id: string }[];
}

/**
 * Compteur séparé des sorties prestataire (hors activité du club), non nominatif.
 * Même règle que les sorties du club : toutes les sorties passées non supprimées de l'année.
 */
export const fetchExternalYearStats = async (year: number): Promise<ExternalYearStats> => {
  const { data, error } = await supabase
    .from("outings")
    .select("id, reservations(status, is_present), historical_outing_participants(member_id)")
    .eq("is_external" as never, true as never)
    .eq("is_deleted", false)
    .gte("date_time", `${year}-01-01T00:00:00`)
    .lte("date_time", `${year}-12-31T23:59:59`)
    .lt("date_time", new Date().toISOString());
  if (error) throw error;

  const counts = ((data ?? []) as unknown as Row[]).map(
    (o) =>
      o.historical_outing_participants.length ||
      o.reservations.filter((r) => r.status === "confirmé" && r.is_present).length
  );
  return {
    outings: counts.length,
    participations: counts.reduce((sum, n) => sum + n, 0),
    withoutAttendance: counts.filter((n) => n === 0).length,
  };
};

/** « En plus : 3 sorties avec prestataire externe (24 participations), … » ; null s'il n'y en a pas */
export const externalStatsLine = (outings: number, participations: number): string | null => {
  if (!outings) return null;
  const s = (n: number) => (n > 1 ? "s" : "");
  return `En plus : ${outings} sortie${s(outings)} avec prestataire externe (${participations} participation${s(participations)}), hors chiffres du club ci-dessus`;
};
