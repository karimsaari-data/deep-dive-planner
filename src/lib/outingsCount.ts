import { supabase } from "@/integrations/supabase/client";

export interface YearOutingsCount {
  total: number;
  /** Part des sorties encadrées par un prestataire externe */
  external: number;
}

/** Sorties d'un membre sur une année civile (présences pointées et sorties historiques) : détermine son niveau. */
export const fetchYearOutingsCount = async (
  user: { id: string; email?: string },
  year: number
): Promise<YearOutingsCount> => {
  const startOfYear = `${year}-01-01T00:00:00`;
  const endOfYear = `${year}-12-31T23:59:59`;
  const nowIso = new Date().toISOString();

  const { data: presences, error } = await supabase
    .from("reservations")
    .select("outing:outings!inner(date_time, is_external)")
    .eq("user_id", user.id)
    .eq("status", "confirmé")
    .eq("is_present", true)
    .gte("outing.date_time", startOfYear)
    .lte("outing.date_time", endOfYear)
    .lt("outing.date_time", nowIso);
  if (error) throw error;

  // Participants historiques, rapprochés par e-mail
  const email = user.email?.toLowerCase();
  let histCount = 0;
  if (email) {
    const { data: memberRow } = await supabase
      .from("club_members_directory")
      .select("id")
      .eq("email", email)
      .maybeSingle();
    if (memberRow) {
      const { count } = await supabase
        .from("historical_outing_participants")
        .select("outing_id, outing:outings!inner(date_time)", { count: "exact", head: true })
        .eq("member_id", memberRow.id)
        .gte("outing.date_time", startOfYear)
        .lte("outing.date_time", endOfYear)
        .lt("outing.date_time", nowIso);
      histCount = count || 0;
    }
  }

  const rows = (presences ?? []) as unknown as { outing: { is_external: boolean } }[];
  return {
    total: rows.length + histCount,
    external: rows.filter((r) => r.outing.is_external).length,
  };
};
