import { formatBoardRole } from "@/lib/boardRole";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { fetchExternalYearStats } from "@/lib/externalStats";
import { FISH_LEVELS, getFishLevel } from "@/hooks/useTrombinoscope";

export interface PDFMember {
  id: string;
  first_name: string;
  last_name: string;
  avatar_url: string | null;
  board_role: string | null;
  board_label?: string;
  is_encadrant: boolean;
  apnea_level: string | null;
}

export interface PDFDemographics {
  totalMembers: number;
  averageAge: number;
  ageData: Array<{ name: string; value: number }>;
  genderData: Array<{ name: string; value: number }>;
  levelData: Array<{ name: string; value: number }>;
}

// Participation aux sorties (agrégée, non nominative)
export interface PDFParticipationMonth {
  month: string;
  participations: number;
  outings: number;
}

export interface PDFParticipationType {
  name: string; // type de sortie (Mer, Dépollution, Piscine…)
  participations: number;
  outings: number;
}

export interface PDFParticipationStats {
  participants: number; // personnes différentes ayant participé à au moins une sortie
  seasonMembersParticipating: number; // dont adhérents de la saison
  seasonMembers: number;
  participationRate: number; // % des adhérents de la saison ayant participé
  avgPerParticipant: number; // participations par participant (1 décimale)
  avgPerOuting: number; // participants par sortie (1 décimale)
  monthly: PDFParticipationMonth[];
  byType: PDFParticipationType[];
}

// Indicateurs d'encadrement agrégés (non nominatifs)
export interface PDFStaffMonth {
  month: string; // « janv. », « févr. »…
  outings: number; // sorties du mois
  encadrants: number; // encadrants différents mobilisés dans le mois
}

export interface PDFStaffStats {
  activeEncadrants: number; // encadrants ayant encadré au moins une sortie
  totalOutings: number;
  avgOutingsPerEncadrant: number; // 1 décimale
  avgEncadrantsPerOuting: number; // 1 décimale
  coEncadrementRate: number; // % de sorties avec au moins 2 encadrants
  outingsWithoutEncadrant: number;
  monthly: PDFStaffMonth[];
}

export interface PDFTopLocation {
  id: string;
  name: string;
  photo_url: string | null;
  latitude: number | null;
  longitude: number | null;
  count: number;
}

export interface PDFEquipmentItem {
  name: string;
  quantity: number;
  unitPrice: number;
  totalValue: number;
}

export interface PDFStats {
  totalMembers: number;
  totalEncadrants: number;
  totalOutings: number;
  totalParticipations: number;
  seasonYear: number;
  periodStart: string; // ISO date (1er janvier)
  periodEnd: string; // ISO date (date de génération)
  externalOutings: number; // sorties prestataire, compteur séparé
  externalParticipations: number;
  firstOutingDate: string | null; // première sortie comptabilisée dans l'app
}

export interface PDFFishLevel {
  name: string;
  emoji: string;
  min: number;
  max: number | null; // null = pas de plafond
  count: number;
}

export interface PDFPhoto {
  url: string;
  title: string;
  dateTime: string;
  location: string;
}

export interface PDFPhotos {
  items: PDFPhoto[]; // sélection répartie sur l'année (24 max, 6 par page)
  totalPhotos: number;
  totalOutings: number;
}

export const PHOTOS_PER_PAGE = 6;
export const MAX_PHOTOS = 24;

export interface PDFGenderSplit {
  homme: number;
  femme: number;
  autre: number;
}

export interface PDFMembership {
  seasonYear: number;
  total: number;
  newCount: number; // date d'entrée dans la saison (joined_at)
  renewedCount: number;
  previousSeasonTotal: number; // adhérents de la saison précédente
  all: PDFGenderSplit;
  newMembers: PDFGenderSplit;
  renewed: PDFGenderSplit;
}

export interface PDFRetentionSeason {
  season: number;
  total: number;
  retained: number | null; // déjà adhérents la saison d'avant (null = saison d'avant non suivie)
  entrants: number | null; // nouveaux ou de retour
}

export interface PDFRetention {
  seasons: PDFRetentionSeason[]; // ordre chronologique
  seasonYear: number;
  previousSeasonTotal: number;
  retained: number; // adhérents de la saison précédente réinscrits
  departures: number; // adhérents de la saison précédente non réinscrits
  retentionRate: number; // %
  previousRetentionRate: number | null; // % de la transition d'avant
  entrants: number;
}

export interface PDFComplianceItem {
  label: string;
  ok: number;
  rate: number; // %
}

export interface PDFCompliance {
  total: number;
  items: PDFComplianceItem[];
  complete: number; // dossiers avec tous les points ci-dessus
  completeRate: number;
}

export interface PDFReportData {
  retention: PDFRetention;
  compliance: PDFCompliance;
  membership: PDFMembership;
  photos: PDFPhotos;
  fishLevels: PDFFishLevel[];
  bureau: PDFMember[];
  allEncadrants: PDFMember[];
  stats: PDFStats;
  demographics: PDFDemographics;
  participation: PDFParticipationStats;
  staff: PDFStaffStats;
  topLocations: PDFTopLocation[];
  equipment: {
    items: PDFEquipmentItem[];
    totalValue: number;
  };
}

export const usePDFReportData = (year: number) => {
  return useQuery({
    queryKey: ["pdf-report-data", year],
    queryFn: async (): Promise<PDFReportData> => {
      const startOfYear = `${year}-01-01T00:00:00`;
      const endOfYear = `${year}-12-31T23:59:59`;
      const now = new Date().toISOString();

      // Saison courante : sept. -> août (saison N+1 à partir de septembre).
      // Pour un rapport sur une année passée, la saison = l'année demandée.
      const today = new Date();
      const currentSeason = today.getMonth() >= 8 ? today.getFullYear() + 1 : today.getFullYear();
      const seasonYear = year === today.getFullYear() ? currentSeason : year;

      // 1. Fetch trombinoscope data
      const { data: trombiData, error: trombiError } = await supabase
        .rpc("get_trombinoscope_members");
      
      if (trombiError) throw trombiError;

      // Role weights for bureau sorting
      const roleWeights: Record<string, number> = {
        "Président": 1,
        "Vice-Président": 2,
        "Trésorier": 3,
        "Secrétaire": 4,
        "Trésorier Adjoint": 5,
        "Secrétaire Adjoint": 6,
        "Membre du bureau": 7,
      };

      const allMembers: PDFMember[] = (trombiData || []).map((m: any) => ({
        id: m.id,
        first_name: m.first_name,
        last_name: m.last_name,
        avatar_url: m.avatar_url || null,
        board_role: m.board_role,
        is_encadrant: m.is_encadrant ?? false,
        apnea_level: m.apnea_level,
      }));

      const bureau = allMembers
        .filter((m) => m.board_role)
        .sort((a, b) => {
          const weightA = roleWeights[a.board_role!] ?? 99;
          const weightB = roleWeights[b.board_role!] ?? 99;
          if (weightA !== weightB) return weightA - weightB;
          return a.last_name.localeCompare(b.last_name, "fr");
        });

      // All encadrants (including bureau members if they are encadrants)
      const allEncadrants = allMembers
        .filter((m) => m.is_encadrant)
        .sort((a, b) => a.last_name.localeCompare(b.last_name, "fr"));

      // 2. Fetch demographics from club_members_directory + membership_yearly_status
      const { data: allMembersDir, error: membersDirError } = await supabase
        .from("club_members_directory")
        .select("id, birth_date, gender, email, joined_at");

      if (membersDirError) throw membersDirError;

      // Accord féminin des titres (bureau et encadrants partagent les mêmes objets)
      const feminineIds = new Set((allMembersDir || []).filter((m) => m.gender === "Femme").map((m) => m.id));
      allMembers.forEach((m) => {
        if (m.board_role && feminineIds.has(m.id)) m.board_label = formatBoardRole(m.board_role, true);
      });

      // Adhérents de la saison courante uniquement (membership_yearly_status)
      const { data: seasonStatuses, error: seasonError } = await supabase
        .from("membership_yearly_status")
        .select("member_id, apnea_level, is_encadrant, payment_status, medical_certificate_ok, buddies_charter_signed, fsgt_insurance_ok, license_document_path, license_expiry_date")
        .eq("season_year", seasonYear);

      if (seasonError) throw seasonError;

      const membershipStatuses = seasonStatuses || [];
      const seasonMemberIds = new Set(membershipStatuses.map(s => s.member_id));
      const membersDir = (allMembersDir || []).filter(m => seasonMemberIds.has(m.id));
      const totalEncadrants = membershipStatuses.filter(s => s.is_encadrant).length;

      const levelMap = new Map(membershipStatuses?.map(s => [s.member_id, s.apnea_level]) || []);

      const ageRanges: Record<string, number> = {
        "Moins de 18": 0, "18-25": 0, "26-35": 0, "36-45": 0, "46-55": 0, "56-65": 0, "65+": 0, "Non renseigné": 0,
      };
      const genderCount: Record<string, number> = {
        "Homme": 0, "Femme": 0, "Non renseigné": 0,
      };
      const levelCount: Record<string, number> = {};
      let levelMissing = 0;

      let totalAge = 0;
      let ageCount = 0;
      const nowDate = new Date();

      membersDir?.forEach((m) => {
        if (m.birth_date) {
          const birthDate = new Date(m.birth_date);
          const age = Math.floor((nowDate.getTime() - birthDate.getTime()) / (365.25 * 24 * 60 * 60 * 1000));
          totalAge += age;
          ageCount++;
          if (age < 18) ageRanges["Moins de 18"]++;
          else if (age <= 25) ageRanges["18-25"]++;
          else if (age <= 35) ageRanges["26-35"]++;
          else if (age <= 45) ageRanges["36-45"]++;
          else if (age <= 55) ageRanges["46-55"]++;
          else if (age <= 65) ageRanges["56-65"]++;
          else ageRanges["65+"]++;
        } else {
          ageRanges["Non renseigné"]++;
        }
        if (m.gender === "Homme" || m.gender === "Femme") {
          genderCount[m.gender]++;
        } else {
          genderCount["Non renseigné"]++;
        }
        const apneaLevel = levelMap.get(m.id);
        if (apneaLevel) {
          levelCount[apneaLevel] = (levelCount[apneaLevel] || 0) + 1;
        } else {
          levelMissing++;
        }
      });

      // Répartition des niveaux sur 100 % des adhérents : les niveaux les moins
      // fréquents sont regroupés en « Autres » et les niveaux absents en « Non renseigné ».
      const MAX_LEVEL_BARS = 8;
      const namedLevels = Object.entries(levelCount).sort((a, b) => b[1] - a[1]);
      const slots = levelMissing > 0 ? MAX_LEVEL_BARS - 1 : MAX_LEVEL_BARS;
      const levelData: Array<{ name: string; value: number }> = [];
      if (namedLevels.length > slots) {
        namedLevels.slice(0, slots - 1).forEach(([name, value]) => levelData.push({ name, value }));
        const rest = namedLevels.slice(slots - 1);
        levelData.push({ name: `Autres (${rest.length})`, value: rest.reduce((sum, [, v]) => sum + v, 0) });
      } else {
        namedLevels.forEach(([name, value]) => levelData.push({ name, value }));
      }
      if (levelMissing > 0) levelData.push({ name: "Non renseigné", value: levelMissing });

      const demographics: PDFDemographics = {
        totalMembers: membersDir?.length || 0,
        averageAge: ageCount > 0 ? Math.round(totalAge / ageCount) : 0,
        ageData: Object.entries(ageRanges).map(([name, value]) => ({ name, value })).filter(d => d.value > 0),
        genderData: Object.entries(genderCount).map(([name, value]) => ({ name, value })).filter(d => d.value > 0),
        levelData,
      };

      // 3. Fetch stats (outings count, participations)
      const { data: outings, error: outingsError } = await supabase
        .from("outings")
        .select("id, date_time, organizer_id, location, location_id, outing_type")
        .gte("date_time", startOfYear)
        .lte("date_time", endOfYear)
        .lt("date_time", now)
        .eq("is_deleted", false)
        // Sorties prestataire : hors activité du club (mais comptées dans les niveaux, 6b)
        .eq("is_external" as never, false as never);

      if (outingsError) throw outingsError;

      const outingIds = outings?.map(o => o.id) || [];

      // Get historical participants
      const { data: historicalParticipants, error: hpError } = await supabase
        .from("historical_outing_participants")
        .select("outing_id, member_id, member:club_members_directory(id, email)")
        .in("outing_id", outingIds.length > 0 ? outingIds : ['00000000-0000-0000-0000-000000000000']);

      if (hpError) throw hpError;

      // Get is_encadrant from membership status for historical participants
      const historicalMemberIds = [...new Set(historicalParticipants?.map(hp => hp.member_id) || [])];
      const { data: historicalMembershipStatuses } = await supabase
        .from("membership_yearly_status")
        .select("member_id, is_encadrant")
        .eq("season_year", seasonYear)
        .in("member_id", historicalMemberIds.length > 0 ? historicalMemberIds : ['00000000-0000-0000-0000-000000000000']);

      const historicalEncadrantMap = new Map(historicalMembershipStatuses?.map(s => [s.member_id, s.is_encadrant]) || []);

      const historicalOutingIds = new Set(historicalParticipants?.map(hp => hp.outing_id) || []);

      // Get regular reservations with presence
      const { data: reservations, error: resError } = await supabase
        .from("reservations")
        .select("outing_id, user_id, is_present")
        .in("outing_id", outingIds.length > 0 ? outingIds : ['00000000-0000-0000-0000-000000000000'])
        .eq("status", "confirmé")
        .eq("is_present", true);

      if (resError) throw resError;

      // Count valid outings
      const presentCountByOuting = new Map<string, number>();
      reservations?.forEach(r => {
        presentCountByOuting.set(r.outing_id, (presentCountByOuting.get(r.outing_id) || 0) + 1);
      });

      let totalValidOutings = 0;
      let totalParticipations = 0;
      const validOutingIds = new Set<string>();
      const participationByOuting = new Map<string, number>();
      const locationCountMap = new Map<string, { name: string; id: string | null; count: number }>();

      outings?.forEach(o => {
        const isHistorical = historicalOutingIds.has(o.id);
        const presentCount = presentCountByOuting.get(o.id) || 0;
        
        // Même règle que "Liste des sorties" de l'app : toutes les sorties
        // passées non supprimées comptent, même sans présence saisie.
        totalValidOutings++;
        validOutingIds.add(o.id);
        const hpCount = historicalParticipants?.filter(hp => hp.outing_id === o.id).length || 0;
        const outingParticipations = isHistorical ? hpCount : presentCount;
        totalParticipations += outingParticipations;
        participationByOuting.set(o.id, outingParticipations);
        
        // Count locations for valid outings
        if (validOutingIds.has(o.id)) {
          const locationKey = (o.location || "").trim().toLowerCase() || o.location_id;
          const existing = locationCountMap.get(locationKey);
          if (existing) {
            existing.count++;
          } else {
            locationCountMap.set(locationKey, { 
              name: o.location, 
              id: o.location_id,
              count: 1 
            });
          }
        }
      });

      const validDates = (outings || [])
        .filter(o => validOutingIds.has(o.id))
        .map(o => o.date_time)
        .sort();

      const external = await fetchExternalYearStats(year);

      const stats: PDFStats = {
        totalMembers: membersDir.length,
        totalEncadrants,
        totalOutings: totalValidOutings,
        totalParticipations,
        externalOutings: external.outings,
        externalParticipations: external.participations,
        seasonYear,
        periodStart: validDates[0] || startOfYear,
        periodEnd: now,
        firstOutingDate: validDates[0] || null,
      };

      // 4. Top participants
      const participantCountMap = new Map<string, { name: string; count: number; code: string }>();

      const userIds = [...new Set(reservations?.map(r => r.user_id) || [])];
      const { data: profiles } = await supabase
        .from("profiles")
        .select("id, first_name, last_name, member_code, email")
        .in("id", userIds.length > 0 ? userIds : ['00000000-0000-0000-0000-000000000000']);

      const profileMap = new Map(profiles?.map(p => [p.id, p]) || []);

      reservations?.forEach(r => {
        const isHistorical = historicalOutingIds.has(r.outing_id);
        
        if (isHistorical) return;
        
        const profile = profileMap.get(r.user_id);
        if (!profile) return;
        
        const key = profile.email?.toLowerCase() || r.user_id;
        const existing = participantCountMap.get(key);
        if (existing) {
          existing.count++;
        } else {
          participantCountMap.set(key, {
            name: `${profile.first_name} ${profile.last_name}`,
            count: 1,
            code: profile.member_code || "",
          });
        }
      });

      const { data: clubMembers } = await supabase
        .from("club_members_directory")
        .select("id, first_name, last_name, member_id, email");

      const clubMemberMap = new Map(clubMembers?.map(m => [m.id, m]) || []);

      historicalParticipants?.forEach(hp => {
        const member = clubMemberMap.get(hp.member_id);
        if (!member) return;
        
        const key = member.email?.toLowerCase() || hp.member_id;
        const existing = participantCountMap.get(key);
        if (existing) {
          existing.count++;
        } else {
          participantCountMap.set(key, {
            name: `${member.first_name} ${member.last_name}`,
            count: 1,
            code: member.member_id || "",
          });
        }
      });

      // Participation agrégée (aucun nom) : mêmes présences que le total de plongées
      const seasonEmails = new Set(membersDir.map(m => m.email?.toLowerCase()).filter(Boolean));
      const participantKeys = Array.from(participantCountMap.keys());
      const seasonMembersParticipating = participantKeys.filter(k => seasonEmails.has(k)).length;
      const monthFmtP = new Intl.DateTimeFormat("fr-FR", { month: "short" });
      const monthlyP = new Map<number, { participations: number; outings: number }>();
      const typeP = new Map<string, { participations: number; outings: number }>();
      outings?.forEach(o => {
        if (!validOutingIds.has(o.id)) return;
        const pc = participationByOuting.get(o.id) || 0;
        const m = new Date(o.date_time).getMonth();
        const me = monthlyP.get(m) ?? { participations: 0, outings: 0 };
        me.participations += pc;
        me.outings++;
        monthlyP.set(m, me);
        const type = (o as { outing_type?: string }).outing_type || "Autre";
        const te = typeP.get(type) ?? { participations: 0, outings: 0 };
        te.participations += pc;
        te.outings++;
        typeP.set(type, te);
      });
      const roundP = (n: number) => Math.round(n * 10) / 10;
      const firstMonthP = monthlyP.size > 0 ? Math.min(...monthlyP.keys()) : 0;
      const lastMonthP = monthlyP.size > 0 ? Math.max(...monthlyP.keys()) : -1;
      const participation: PDFParticipationStats = {
        participants: participantKeys.length,
        seasonMembersParticipating,
        seasonMembers: membersDir.length,
        participationRate: membersDir.length > 0 ? Math.round((seasonMembersParticipating / membersDir.length) * 100) : 0,
        avgPerParticipant: participantKeys.length > 0 ? roundP(totalParticipations / participantKeys.length) : 0,
        avgPerOuting: totalValidOutings > 0 ? roundP(totalParticipations / totalValidOutings) : 0,
        monthly: Array.from({ length: Math.max(lastMonthP - firstMonthP + 1, 0) }, (_, i) => i + firstMonthP).map(m => ({
          month: monthFmtP.format(new Date(2000, m, 1)),
          participations: monthlyP.get(m)?.participations ?? 0,
          outings: monthlyP.get(m)?.outings ?? 0,
        })),
        byType: Array.from(typeP.entries())
          .map(([name, v]) => ({ name, ...v }))
          .sort((a, b) => b.participations - a.participations),
      };

      // 5. Top encadrants
      // Encadrants (emails) de chaque sortie, co-encadrants inclus
      const staffByOuting = new Map<string, Set<string>>();

      const encadrantByHistoricalOuting = new Map<string, string>();
      const hpByOuting = new Map<string, any[]>();
      historicalParticipants?.forEach(hp => {
        const existing = hpByOuting.get(hp.outing_id) || [];
        existing.push(hp);
        hpByOuting.set(hp.outing_id, existing);
      });

      hpByOuting.forEach((hps, outingId) => {
        const encadrants = hps.filter((hp: any) => historicalEncadrantMap.get(hp.member_id) === true);
        if (encadrants.length === 1) {
          const member = clubMemberMap.get(encadrants[0].member_id);
          if (member) {
            encadrantByHistoricalOuting.set(outingId, member.email?.toLowerCase() || "");
          }
        }
      });

      // Co-encadrants (table absente des types générés)
      type CoInstructorRow = { outing_id: string; user_id: string };
      const coInstructorQuery = supabase.from("outing_co_instructors" as never) as unknown as {
        select: (cols: string) => {
          in: (col: string, values: string[]) => Promise<{ data: CoInstructorRow[] | null }>;
        };
      };
      const { data: coRows } = await coInstructorQuery
        .select("outing_id, user_id")
        .in("outing_id", outingIds.length > 0 ? outingIds : ['00000000-0000-0000-0000-000000000000']);

      const organizerIds = [...new Set(outings?.map(o => o.organizer_id).filter(Boolean) || [])] as string[];
      const coUserIds = (coRows || []).map(r => r.user_id);
      const staffProfileIds = [...new Set([...organizerIds, ...coUserIds])];
      const { data: organizerProfiles } = await supabase
        .from("profiles")
        .select("id, first_name, last_name, email")
        .in("id", staffProfileIds.length > 0 ? staffProfileIds : ['00000000-0000-0000-0000-000000000000']);

      const organizerProfileMap = new Map(organizerProfiles?.map(p => [p.id, p]) || []);

      const coByOuting = new Map<string, string[]>();
      (coRows || []).forEach(r => {
        const list = coByOuting.get(r.outing_id) || [];
        list.push(r.user_id);
        coByOuting.set(r.outing_id, list);
      });

      // Règle du club : une sortie compte 1 pour chaque encadrant, y compris en
      // co-encadrement (même règle que Statistiques > Encadrants).
      outings?.forEach(o => {
        if (!validOutingIds.has(o.id)) return;

        const staff = new Map<string, string>(); // email -> nom (dédoublonné par sortie)

        if (historicalOutingIds.has(o.id)) {
          const email = encadrantByHistoricalOuting.get(o.id) || "";
          const member = email ? clubMembers?.find(m => m.email?.toLowerCase() === email) : undefined;
          if (member) staff.set(email, `${member.first_name} ${member.last_name}`);
        }

        // Organisateur (sortie classique, ou sortie historique sans encadrant identifié)
        if (staff.size === 0 && o.organizer_id) {
          const profile = organizerProfileMap.get(o.organizer_id);
          if (profile?.email) staff.set(profile.email.toLowerCase(), `${profile.first_name} ${profile.last_name}`);
        }

        (coByOuting.get(o.id) || []).forEach(userId => {
          const profile = organizerProfileMap.get(userId);
          if (profile?.email) staff.set(profile.email.toLowerCase(), `${profile.first_name} ${profile.last_name}`);
        });

        staffByOuting.set(o.id, new Set(staff.keys()));
      });

      // Indicateurs agrégés : une sortie compte 1 pour chaque encadrant (co-encadrement inclus)
      const monthFmt = new Intl.DateTimeFormat("fr-FR", { month: "short" });
      const monthlyMap = new Map<number, { outings: number; staff: Set<string> }>();
      const everyone = new Set<string>();
      let staffSlots = 0;
      let coOutings = 0;
      let withoutEncadrant = 0;
      outings?.forEach(o => {
        if (!validOutingIds.has(o.id)) return;
        const emails = staffByOuting.get(o.id) ?? new Set<string>();
        const m = new Date(o.date_time).getMonth();
        const entry = monthlyMap.get(m) ?? { outings: 0, staff: new Set<string>() };
        entry.outings++;
        emails.forEach(e => { entry.staff.add(e); everyone.add(e); });
        monthlyMap.set(m, entry);
        staffSlots += emails.size;
        if (emails.size >= 2) coOutings++;
        if (emails.size === 0) withoutEncadrant++;
      });
      const round1 = (n: number) => Math.round(n * 10) / 10;
      const firstMonth = monthlyMap.size > 0 ? Math.min(...monthlyMap.keys()) : 0;
      const lastMonth = monthlyMap.size > 0 ? Math.max(...monthlyMap.keys()) : -1;
      const staffStats: PDFStaffStats = {
        activeEncadrants: everyone.size,
        totalOutings: totalValidOutings,
        avgOutingsPerEncadrant: everyone.size > 0 ? round1(staffSlots / everyone.size) : 0,
        avgEncadrantsPerOuting: totalValidOutings > 0 ? round1(staffSlots / totalValidOutings) : 0,
        coEncadrementRate: totalValidOutings > 0 ? Math.round((coOutings / totalValidOutings) * 100) : 0,
        outingsWithoutEncadrant: withoutEncadrant,
        // Du premier au dernier mois avec une sortie, mois creux compris
        monthly: Array.from({ length: Math.max(lastMonth - firstMonth + 1, 0) }, (_, i) => i + firstMonth).map((m) => ({
          month: monthFmt.format(new Date(2000, m, 1)),
          outings: monthlyMap.get(m)?.outings ?? 0,
          encadrants: monthlyMap.get(m)?.staff.size ?? 0,
        })),
      };

      // 6. Top locations with photos
      const { data: locations } = await supabase
        .from("locations")
        .select("id, name, photo_url, latitude, longitude");

      const locationMap = new Map(locations?.map(l => [l.id, l]) || []);

      const topLocations: PDFTopLocation[] = Array.from(locationCountMap.entries())
        .map(([key, data]) => {
          const location = data.id ? locationMap.get(data.id) : null;
          return {
            id: data.id || key,
            name: location?.name || data.name,
            photo_url: location?.photo_url || null,
            latitude: location?.latitude || null,
            longitude: location?.longitude || null,
            count: data.count,
          };
        })
        .sort((a, b) => b.count - a.count)
        .slice(0, 10);

      // 6b. Niveaux "poissons" (même règle que le trombinoscope de l'app :
      // présences de l'année civile, sans filtre de seuil par sortie)
      const { data: allPresences } = await supabase
        .from("reservations")
        .select("user_id, outing:outings!inner(date_time)")
        .eq("status", "confirmé")
        .eq("is_present", true)
        .gte("outing.date_time", startOfYear)
        .lte("outing.date_time", endOfYear)
        .lt("outing.date_time", now);

      const { data: allProfiles } = await supabase.from("profiles").select("id, email");
      const emailByUserId = new Map((allProfiles || []).map(p => [p.id, p.email?.toLowerCase() || ""]));

      const presencesByEmail = new Map<string, number>();
      (allPresences || []).forEach((r: any) => {
        const email = emailByUserId.get(r.user_id);
        if (email) presencesByEmail.set(email, (presencesByEmail.get(email) || 0) + 1);
      });

      const { data: histPresences } = await supabase
        .from("historical_outing_participants")
        .select("member:club_members_directory(email), outing:outings!inner(date_time)")
        .gte("outing.date_time", startOfYear)
        .lte("outing.date_time", endOfYear)
        .lt("outing.date_time", now);

      (histPresences || []).forEach((hp: any) => {
        const email = hp.member?.email?.toLowerCase();
        if (email) presencesByEmail.set(email, (presencesByEmail.get(email) || 0) + 1);
      });

      const levelCounts = new Map<string, number>(FISH_LEVELS.map(l => [l.name, 0]));
      membersDir.forEach(m => {
        const n = presencesByEmail.get(m.email?.toLowerCase() || "") || 0;
        const lvl = getFishLevel(n).name;
        levelCounts.set(lvl, (levelCounts.get(lvl) || 0) + 1);
      });

      const fishLevels: PDFFishLevel[] = FISH_LEVELS.map((l, i) => ({
        name: l.name,
        emoji: l.emoji,
        min: l.min,
        max: i < FISH_LEVELS.length - 1 ? FISH_LEVELS[i + 1].min - 1 : null,
        count: levelCounts.get(l.name) || 0,
      }));

      // 6b'. Parité et nouveaux adhérents de la saison.
      // Nouveau = date d'entrée (joined_at) à partir du 1er septembre de la saison ;
      // à défaut de date, aucune inscription sur une saison précédente dans l'application.
      const seasonStart = `${seasonYear - 1}-09-01`;
      const { data: priorStatuses, error: priorError } = await supabase
        .from("membership_yearly_status")
        .select("member_id, season_year")
        .lt("season_year", seasonYear);

      if (priorError) throw priorError;

      const priorIds = new Set((priorStatuses || []).map(p => p.member_id));
      const previousSeasonTotal = (priorStatuses || []).filter(p => p.season_year === seasonYear - 1).length;

      const emptySplit = (): PDFGenderSplit => ({ homme: 0, femme: 0, autre: 0 });
      const addToSplit = (split: PDFGenderSplit, gender: string | null) => {
        if (gender === "Homme") split.homme++;
        else if (gender === "Femme") split.femme++;
        else split.autre++;
      };
      const genderAll = emptySplit();
      const genderNew = emptySplit();
      const genderRenewed = emptySplit();
      membersDir.forEach(m => {
        addToSplit(genderAll, m.gender);
        const isNew = m.joined_at ? m.joined_at >= seasonStart : !priorIds.has(m.id);
        addToSplit(isNew ? genderNew : genderRenewed, m.gender);
      });

      const membership: PDFMembership = {
        seasonYear,
        total: membersDir.length,
        newCount: genderNew.homme + genderNew.femme + genderNew.autre,
        renewedCount: genderRenewed.homme + genderRenewed.femme + genderRenewed.autre,
        previousSeasonTotal,
        all: genderAll,
        newMembers: genderNew,
        renewed: genderRenewed,
      };

      // 6d. Fidélisation : réinscription d'une saison sur l'autre
      const seasonSets = new Map<number, Set<string>>();
      (priorStatuses || []).forEach(r => {
        const set = seasonSets.get(r.season_year) ?? new Set<string>();
        set.add(r.member_id);
        seasonSets.set(r.season_year, set);
      });
      seasonSets.set(seasonYear, seasonMemberIds);
      const pct1 = (n: number, t: number) => (t > 0 ? Math.round((n / t) * 100) : 0);
      const retentionSeasons: PDFRetentionSeason[] = [seasonYear - 2, seasonYear - 1, seasonYear]
        .filter(y => (seasonSets.get(y)?.size ?? 0) > 0)
        .map(y => {
          const cur = seasonSets.get(y)!;
          const prev = seasonSets.get(y - 1);
          const retained = prev && prev.size > 0 ? [...cur].filter(id => prev.has(id)).length : null;
          return { season: y, total: cur.size, retained, entrants: retained === null ? null : cur.size - retained };
        });
      const prevSet = seasonSets.get(seasonYear - 1) ?? new Set<string>();
      const retainedNow = [...prevSet].filter(id => seasonMemberIds.has(id)).length;
      const prevPrevSet = seasonSets.get(seasonYear - 2);
      const previousRetentionRate =
        prevPrevSet && prevPrevSet.size > 0
          ? pct1([...prevPrevSet].filter(id => prevSet.has(id)).length, prevPrevSet.size)
          : null;
      const retention: PDFRetention = {
        seasons: retentionSeasons,
        seasonYear,
        previousSeasonTotal: prevSet.size,
        retained: retainedNow,
        departures: prevSet.size - retainedNow,
        retentionRate: pct1(retainedNow, prevSet.size),
        previousRetentionRate,
        entrants: seasonMemberIds.size - retainedNow,
      };

      // 6e. Sécurité et conformité : taux uniquement, aucune donnée nominative
      const todayIso = new Date().toISOString().slice(0, 10);
      type SeasonStatus = (typeof membershipStatuses)[number];
      const complianceTotal = membershipStatuses.length;
      const isLicenseOk = (st: SeasonStatus) =>
        !!st.license_document_path && (!st.license_expiry_date || st.license_expiry_date >= todayIso);
      const countOk = (fn: (st: SeasonStatus) => boolean) => membershipStatuses.filter(fn).length;
      const complianceItems: PDFComplianceItem[] = [
        { label: "Cotisation payée", ok: countOk(st => !!st.payment_status) },
        { label: "Certificat médical valide", ok: countOk(st => !!st.medical_certificate_ok) },
        { label: "Charte des binômes signée", ok: countOk(st => !!st.buddies_charter_signed) },
        { label: "Assurance FSGT à jour", ok: countOk(st => !!st.fsgt_insurance_ok) },
        { label: "Licence FSGT déposée et valide", ok: countOk(isLicenseOk) },
      ].map(i => ({ ...i, rate: pct1(i.ok, complianceTotal) }));
      const completeCount = countOk(st =>
        !!st.payment_status && !!st.medical_certificate_ok && !!st.buddies_charter_signed && !!st.fsgt_insurance_ok && isLicenseOk(st)
      );
      const compliance: PDFCompliance = {
        total: complianceTotal,
        items: complianceItems,
        complete: completeCount,
        completeRate: pct1(completeCount, complianceTotal),
      };

      // 6c. Album photos (même source que l'album du club : outings.photos)
      const { data: photoOutings } = await supabase
        .from("outings")
        .select("id, title, date_time, location, photos, location_details:locations(name)")
        .eq("is_deleted", false)
        .neq("photos", "{}" as unknown as string[])
        .gte("date_time", startOfYear)
        .lte("date_time", endOfYear)
        .lt("date_time", now)
        .order("date_time", { ascending: true });

      const withPhotos = (photoOutings || [])
        .map((o: any) => ({
          title: o.title as string,
          dateTime: o.date_time as string,
          location: (o.location_details?.name || o.location || "") as string,
          urls: ((o.photos || []) as string[]).filter(Boolean),
        }))
        .filter(o => o.urls.length > 0);

      const toPhoto = (o: (typeof withPhotos)[number], url: string): PDFPhoto => ({
        url, title: o.title, dateTime: o.dateTime, location: o.location,
      });

      // Une photo par sortie, réparties sur l'année ; complétées par d'autres photos
      // des mêmes sorties s'il y a moins de sorties que de places.
      let picked: PDFPhoto[] = [];
      if (withPhotos.length >= MAX_PHOTOS) {
        picked = Array.from({ length: MAX_PHOTOS }, (_, i) => {
          const o = withPhotos[Math.floor((i * withPhotos.length) / MAX_PHOTOS)];
          return toPhoto(o, o.urls[0]);
        });
      } else {
        picked = withPhotos.map(o => toPhoto(o, o.urls[0]));
        for (let round = 1; picked.length < MAX_PHOTOS; round++) {
          const before = picked.length;
          for (const o of withPhotos) {
            if (picked.length >= MAX_PHOTOS) break;
            if (o.urls[round]) picked.push(toPhoto(o, o.urls[round]));
          }
          if (picked.length === before) break;
        }
        picked.sort((a, b) => a.dateTime.localeCompare(b.dateTime));
      }

      const photos: PDFPhotos = {
        items: picked,
        totalPhotos: withPhotos.reduce((sum, o) => sum + o.urls.length, 0),
        totalOutings: withPhotos.length,
      };

      // 7. Equipment inventory
      const { data: inventory } = await supabase
        .from("equipment_inventory")
        .select(`
          id,
          catalog:equipment_catalog(name, estimated_value)
        `);

      const equipmentMap = new Map<string, { name: string; quantity: number; unitPrice: number }>();
      
      inventory?.forEach((item: any) => {
        if (!item.catalog) return;
        const name = item.catalog.name;
        const price = item.catalog.estimated_value || 0;
        
        const existing = equipmentMap.get(name);
        if (existing) {
          existing.quantity++;
        } else {
          equipmentMap.set(name, { name, quantity: 1, unitPrice: price });
        }
      });

      const equipmentItems: PDFEquipmentItem[] = Array.from(equipmentMap.values())
        .map(e => ({
          name: e.name,
          quantity: e.quantity,
          unitPrice: e.unitPrice,
          totalValue: e.quantity * e.unitPrice,
        }))
        .sort((a, b) => b.totalValue - a.totalValue);

      const totalEquipmentValue = equipmentItems.reduce((sum, e) => sum + e.totalValue, 0);

      return {
        retention,
        compliance,
        membership,
        photos,
        fishLevels,
        bureau,
        allEncadrants,
        stats,
        demographics,
        participation,
        staff: staffStats,
        topLocations,
        equipment: {
          items: equipmentItems.slice(0, 15),
          totalValue: totalEquipmentValue,
        },
      };
    },
    staleTime: 5 * 60 * 1000,
  });
};
