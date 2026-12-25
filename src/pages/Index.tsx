import { useState, useMemo } from "react";
import { Waves, Loader2, History, ExternalLink, Calendar } from "lucide-react";
import Layout from "@/components/layout/Layout";
import OutingCard from "@/components/outings/OutingCard";
import OutingFilters from "@/components/outings/OutingFilters";
import OutingOriginFilter from "@/components/outings/OutingOriginFilter";
import { matchesOrigin, type OutingOrigin } from "@/lib/externalOuting";
import HeroPhotoLink from "@/components/outings/HeroPhotoLink";
import { useOutings, OutingType } from "@/hooks/useOutings";
import { useAuth } from "@/contexts/AuthContext";
import { useUserRole } from "@/hooks/useUserRole";
import { useIsCurrentUserEncadrant } from "@/hooks/useIsCurrentUserEncadrant";
import { Button } from "@/components/ui/button";
import HistoricalOutingForm from "@/components/outings/HistoricalOutingForm";
import { useCarpoolCounts } from "@/hooks/useCarpoolCounts";
import LandingPage from "@/pages/LandingPage";
import ActivePollsBanner from "@/components/sondages/ActivePollsBanner";
import ClubCalendarWidget from "@/components/calendar/ClubCalendarWidget";

const Index = () => {
  // ── Tous les hooks en premier (règle des hooks React) ─────────────
  const [typeFilter, setTypeFilter] = useState<OutingType | null>(null);
  const [originFilter, setOriginFilter] = useState<OutingOrigin>("all");
  const [showHistoricalForm, setShowHistoricalForm] = useState(false);

  const { user } = useAuth();
  const { isAdmin, isOrganizer } = useUserRole();
  const { data: isEncadrantFromDirectory } = useIsCurrentUserEncadrant();
  const { data: allOutings, isLoading, error } = useOutings(typeFilter);
  const outings = useMemo(() => allOutings?.filter((o) => matchesOrigin(o, originFilter)), [allOutings, originFilter]);
  // Filtre affiché seulement s'il y a une sortie prestataire à distinguer
  const showOriginFilter = originFilter !== "all" || !!allOutings?.some((o) => o.is_external);

  const outingIds = useMemo(() => outings?.map((o) => o.id) || [], [outings]);
  const { data: carpoolCountsMap } = useCarpoolCounts(outingIds);

  // ── Garde : non authentifié → landing page ────────────────────────
  if (!user) return <LandingPage />;

  const canUseHistoricalTool = isAdmin || isOrganizer || !!isEncadrantFromDirectory;

  return (
    <Layout>
      {/* Hero Section */}
      <section className="relative overflow-hidden py-14 text-white md:py-20" style={{ background: "var(--gradient-hero)" }}>
        {/* Rayons de lumière – mêmes que la landing */}
        <svg className="absolute inset-0 h-full w-full pointer-events-none opacity-10" viewBox="0 0 100 100" preserveAspectRatio="none">
          <defs>
            <linearGradient id="hero-ray" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="#a8dcf0" stopOpacity="1" />
              <stop offset="100%" stopColor="#a8dcf0" stopOpacity="0" />
            </linearGradient>
          </defs>
          <polygon points="43,0 49,0 65,100 28,100" fill="url(#hero-ray)" />
          <polygon points="47,0 51,0 56,100 43,100" fill="url(#hero-ray)" />
          <polygon points="51,0 55,0 72,100 56,100" fill="url(#hero-ray)" />
        </svg>

        <div className="container relative mx-auto px-4 md:px-10">
          <p className="mb-2 animate-slide-up text-xs font-semibold tracking-widest text-white/45 uppercase [animation-fill-mode:both]" style={{ letterSpacing: "0.22em" }}>
            Association d'apnée • Côte bleue – Marseille
          </p>
          <h1 className="mb-3 animate-slide-up text-3xl font-bold tracking-widest text-white [animation-delay:100ms] [animation-fill-mode:both] md:text-4xl" style={{ letterSpacing: "0.1em" }}>
            Prochaines sorties
          </h1>
          <div className="flex animate-slide-up flex-wrap items-center gap-4 [animation-delay:200ms] [animation-fill-mode:both]">
            <div className="flex items-center gap-2 text-white/60">
              <Waves className="h-4 w-4" />
              <span className="text-sm">Team Oxygen</span>
            </div>
            <a
              href="#agenda-club"
              className="tap-link flex items-center gap-1.5 text-sm text-white/50 hover:text-white/80 transition-colors"
            >
              <Calendar className="h-3.5 w-3.5" />
              Agenda du club
            </a>
            <HeroPhotoLink />
          </div>
        </div>
      </section>

      <ActivePollsBanner />

      {/* Outings Section */}
      <section className="py-12">
        <div className="container mx-auto px-4">
          <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-2xl font-semibold text-foreground">Prochaines sorties</h2>
              <p className="text-muted-foreground">
                {outings?.length ?? 0} sortie{(outings?.length ?? 0) > 1 ? "s" : ""} à venir
              </p>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
              {canUseHistoricalTool && (
                <Button
                  variant="outline"
                  onClick={() => setShowHistoricalForm(true)}
                  className="w-full gap-2 sm:w-auto"
                >
                  <History className="h-4 w-4" />
                  Archives / Saisie passée
                </Button>
              )}
              <Button asChild variant="outline" className="w-full gap-2 sm:w-auto">
                <a href="https://clean-data-collector.lovable.app" target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="h-4 w-4" />
                  Caractérisation
                </a>
              </Button>
              {showOriginFilter && <OutingOriginFilter value={originFilter} onChange={setOriginFilter} />}
              <OutingFilters activeFilter={typeFilter} onFilterChange={setTypeFilter} />
            </div>
          </div>

          {isLoading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-8 w-8 animate-spin text-primary" />
            </div>
          ) : error ? (
            <div className="rounded-lg border border-destructive/20 bg-destructive/5 p-6 text-center">
              <p className="text-destructive">
                Une erreur est survenue lors du chargement des sorties.
              </p>
            </div>
          ) : outings?.length === 0 ? (
            <div className="rounded-lg border border-border bg-muted/50 p-12 text-center">
              <Waves className="mx-auto mb-4 h-12 w-12 text-muted-foreground/50" />
              <h3 className="mb-2 text-lg font-medium text-foreground">Aucune sortie prévue</h3>
              <p className="text-muted-foreground">
                {originFilter !== "all"
                  ? "Aucune sortie ne correspond aux filtres choisis."
                  : typeFilter
                  ? `Pas de sortie "${typeFilter}" prévue pour le moment.`
                  : "Revenez bientôt pour découvrir nos prochaines aventures !"}
              </p>
            </div>
          ) : (
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {outings?.map((outing, i) => (
                <div
                  key={outing.id}
                  className="animate-slide-up transition-transform duration-300 [animation-fill-mode:both] hover:-translate-y-1"
                  style={{ animationDelay: `${Math.min(i, 8) * 80}ms` }}
                >
                  <OutingCard
                    outing={outing}
                    carpoolInfo={carpoolCountsMap?.get(outing.id)}
                  />
                </div>
              ))}
            </div>
          )}

          {/* Club calendar from Google Calendar */}
          <div id="agenda-club" className="mt-10 scroll-mt-6">
            <ClubCalendarWidget />
          </div>
        </div>
      </section>

      {/* Historical Outing Form Modal */}
      <HistoricalOutingForm
        open={showHistoricalForm}
        onOpenChange={setShowHistoricalForm}
      />
    </Layout>
  );
};

export default Index;
