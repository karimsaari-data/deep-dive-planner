import { useParams, useNavigate, useLocation, Link } from "react-router-dom";
import { formatFullName } from "@/lib/formatName";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import {
  Loader2,
  MapPin,
  Calendar,
  Users,
  Clock,
  Car,
  UserPlus,
  UserMinus,
  Waves,
  Minus,
  Plus,
  Shield,
  ArrowDown,
  Download,
  AlertTriangle,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import Layout from "@/components/layout/Layout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Input } from "@/components/ui/input";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { useAuth } from "@/contexts/AuthContext";
import {
  useOuting,
  useCreateReservation,
  useCancelReservation,
  useUpdateReservationCarpool,
  CarpoolOption,
} from "@/hooks/useOutings";
import { supabase } from "@/integrations/supabase/client";
import { useState } from "react";
import NavigationButton from "@/components/locations/NavigationButton";
import WeatherSummaryBanner from "@/components/weather/WeatherSummaryBanner";
import OutingWeatherCard from "@/components/weather/OutingWeatherCard";
import MarineMiniMap from "@/components/locations/MarineMiniMap";
import SatelliteMiniMap from "@/components/locations/SatelliteMiniMap";
import { Anchor, Satellite } from "lucide-react";
import { useApneaLevels, type ApneaLevel } from "@/hooks/useApneaLevels";
import { useUserRole } from "@/hooks/useUserRole";
import { useMissingLicenseUserIds } from "@/hooks/useLicenseStatus";
import { useIsCurrentUserEncadrant } from "@/hooks/useIsCurrentUserEncadrant";
import { useViewMode } from "@/contexts/ViewModeContext";

import CarpoolSection from "@/components/carpool/CarpoolSection";
import { useCarpools } from "@/hooks/useCarpools";
import ParticipantPhotoDialog from "@/components/participants/ParticipantPhotoDialog";
import ExternalOutingBadge from "@/components/outings/external/ExternalOutingBadge";
import ExternalOutingBanner from "@/components/outings/external/ExternalOutingBanner";
import ExternalPaymentBlock from "@/components/outings/external/ExternalPaymentBlock";
import ExternalTermsCheckbox from "@/components/outings/external/ExternalTermsCheckbox";
import { externalCancellationNotice } from "@/lib/externalOuting";

/** Compute the in-water duration between water entry and exit times */
const formatWaterDuration = (
  entry: string | null | undefined,
  exit: string | null | undefined
): string | null => {
  if (!entry || !exit) return null;
  const [eh, em] = entry.slice(0, 5).split(":").map(Number);
  const [xh, xm] = exit.slice(0, 5).split(":").map(Number);
  const minutes = xh * 60 + xm - (eh * 60 + em);
  if (minutes <= 0) return null;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  if (m === 0) return `${h} h`;
  return `${h} h ${String(m).padStart(2, "0")}`;
};

/** Extract max depth from prerogatives string, e.g. "-40m / 80m dynamique" -> "-40m" */
const extractDepth = (prerogatives: string | null): string | null => {
  if (!prerogatives) return null;
  const match = prerogatives.match(/^(-\d+(?:\s*[àa/]\s*-?\d+)?m)/i);
  if (match) return match[1];
  // Try to find a depth pattern anywhere
  const altMatch = prerogatives.match(/(-\d+m)/);
  return altMatch ? altMatch[1] : null;
};


const OutingView = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { user, loading: authLoading } = useAuth();
  const { data: outing, isLoading } = useOuting(id ?? "");

  const participantsQuery = useQuery({
    queryKey: ["outing-participants", id],
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke("get-outing-participants", {
        body: { outingId: id },
      });
      if (error) throw error;
      return data as {
        organizerId: string | null;
        confirmed: any[];
        waitlist: any[];
      };
    },
    enabled: !!id && !!user,
  });

  const createReservation = useCreateReservation();
  const cancelReservation = useCancelReservation();
  const updateCarpool = useUpdateReservationCarpool();
  const { data: apneaLevels } = useApneaLevels();
  const { data: carpools } = useCarpools(id ?? "");
  const { isOrganizer } = useUserRole();
  const { data: isEncadrantFromDirectory } = useIsCurrentUserEncadrant();
  const { isMemberPreview } = useViewMode();

  // Set of user ids who already have a seat booked in a carpool for this outing
  const bookedPassengerIds = new Set(
    (carpools ?? []).flatMap((c) => (c.passengers ?? []).map((p) => p.passenger_id))
  );
  // Remaining (not yet booked) seats per driver, to stay consistent with the carpool widget
  const remainingSeatsByDriver = new Map(
    (carpools ?? []).map((c) => [
      c.driver_id,
      Math.max(0, (c.available_seats ?? 0) - (c.passengers?.length ?? 0)),
    ])
  );

  const [carpoolOption, setCarpoolOption] = useState<CarpoolOption>("none");
  const [carpoolSeats, setCarpoolSeats] = useState(1);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [showCarpoolEdit, setShowCarpoolEdit] = useState(false);
  const [editCarpoolOption, setEditCarpoolOption] = useState<CarpoolOption>("none");
  const [editCarpoolSeats, setEditCarpoolSeats] = useState(1);
  const [zoomedParticipant, setZoomedParticipant] = useState<{
    firstName: string; lastName: string; avatarUrl: string | null;
  } | null>(null);

  const handleCarpoolOptionChange = (value: CarpoolOption) => {
    setCarpoolOption(value);
    if (value === "driver" && carpoolSeats === 0) {
      setCarpoolSeats(1);
    }
  };

  // Alerte licence réservée aux encadrants (global, de la sortie) et organisateurs
  const canSeeLicenseAlerts =
    !isMemberPreview &&
    (isOrganizer ||
      !!isEncadrantFromDirectory ||
      user?.id === outing?.organizer_id ||
      (outing?.co_instructors ?? []).some((ci) => ci.user_id === user?.id));
  const { data: missingLicenseIds } = useMissingLicenseUserIds(
    (participantsQuery.data?.confirmed ?? outing?.reservations?.filter((r) => r.status === "confirmé") ?? []).map(
      (r: { user_id: string }) => r.user_id
    ),
    canSeeLicenseAlerts
  );
  const { data: ownMissingLicense } = useMissingLicenseUserIds(user ? [user.id] : []);
  const ownLicenseMissing = !!user && !!ownMissingLicense?.has(user.id);

  if (authLoading || isLoading) {
    return (
      <Layout>
        <div className="flex min-h-[50vh] items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      </Layout>
    );
  }

  if (!user) {
    return (
      <Layout>
        <section className="py-12">
          <div className="container mx-auto px-4 text-center">
            <h1 className="text-2xl font-bold text-foreground mb-4">Connexion requise</h1>
            <p className="text-muted-foreground mb-6">Connectez-vous pour voir les détails de cette sortie et vous inscrire.</p>
            <Button variant="ocean" onClick={() => navigate("/auth", { state: { from: location.pathname } })}>
              Se connecter
            </Button>
          </div>
        </section>
      </Layout>
    );
  }

  if (!outing) {
    return (
      <Layout>
        <div className="flex min-h-[50vh] items-center justify-center">
          <p className="text-muted-foreground">Sortie non trouvée</p>
        </div>
      </Layout>
    );
  }

  const organizerId = participantsQuery.data?.organizerId ?? outing.organizer_id;

  const confirmedReservations =
    (participantsQuery.data?.confirmed ??
      outing.reservations?.filter((r) => r.status === "confirmé") ??
      []) as any[];

  const waitlistedReservations =
    (participantsQuery.data?.waitlist ??
      (outing.reservations?.filter((r) => r.status === "en_attente") ?? [])
        .sort(
          (a, b) =>
            new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
        )) as any[];
  
  const outingDate = new Date(outing.date_time);
  const now = new Date();
  const isPast = outingDate < now;
  const isFull = confirmedReservations.length >= outing.max_participants;
  
  const locationDetails = outing.location_details as any;
  // Priority: outing's own cover image → location photo → placeholder
  const locationPhoto = (outing as any).cover_image_url || locationDetails?.photo_url || null;
  const locationCoords = {
    latitude: locationDetails?.latitude,
    longitude: locationDetails?.longitude,
    mapsUrl: locationDetails?.maps_url,
  };

  // Check if user is already registered
  const userReservation = outing.reservations?.find(
    r => r.user_id === user.id && r.status !== "annulé"
  );
  const isRegistered = !!userReservation;
  const isExternal = outing.is_external === true;
  // Ajouté par le référent club : la place n'est confirmée qu'après acceptation personnelle
  const needsAcceptance =
    isExternal && userReservation?.status === "en_attente" && !userReservation.external_terms_accepted_at;

  const isCoInstructor = outing.co_instructors?.some(ci => ci.user_id === user.id) ?? false;
  const coInstructorIds = new Set((outing.co_instructors ?? []).map(ci => ci.user_id));

  // Encadrant de cette sortie (ou encadrant/organisateur global) — voit la procédure accident
  const isEncadrant =
    !isExternal &&
    !isMemberPreview &&
    (isOrganizer ||
      isEncadrantFromDirectory ||
      isCoInstructor ||
      user.id === organizerId);

  const handleOpenCarpoolEdit = () => {
    setEditCarpoolOption((userReservation?.carpool_option as CarpoolOption) ?? "none");
    setEditCarpoolSeats(userReservation?.carpool_seats || 1);
    setShowCarpoolEdit(true);
  };

  const handleCarpoolUpdate = () => {
    if (!outing) return;
    updateCarpool.mutate(
      {
        outingId: outing.id,
        carpoolOption: editCarpoolOption,
        carpoolSeats: editCarpoolOption === "driver" ? editCarpoolSeats : 0,
      },
      { onSuccess: () => setShowCarpoolEdit(false) }
    );
  };

  const handleRegister = () => {
    createReservation.mutate(
      {
        outingId: outing.id,
        carpoolOption,
        carpoolSeats: carpoolOption === "driver" ? carpoolSeats : 0,
        externalTermsAccepted: termsAccepted,
      },
      { onSuccess: () => setTermsAccepted(false) }
    );
  };

  const handleAcceptTerms = () => {
    createReservation.mutate(
      {
        outingId: outing.id,
        carpoolOption: userReservation?.carpool_option ?? "none",
        carpoolSeats: userReservation?.carpool_seats ?? 0,
        externalTermsAccepted: termsAccepted,
      },
      { onSuccess: () => setTermsAccepted(false) }
    );
  };

  const handleCancel = () => {
    cancelReservation.mutate(outing.id);
  };

  // Build a map of apnea level code -> ApneaLevel for quick lookup
  const apneaLevelMap = new Map<string, ApneaLevel>(
    (apneaLevels || []).map(l => [l.code, l])
  );

  // Sort participants: organizer first, then co-instructors, then instructors by level, then others
  const sortedConfirmed = [...confirmedReservations].sort((a, b) => {
    const aIsOrganizer = a.user_id === organizerId;
    const bIsOrganizer = b.user_id === organizerId;
    if (aIsOrganizer && !bIsOrganizer) return -1;
    if (!aIsOrganizer && bIsOrganizer) return 1;

    const aIsCoInstr = coInstructorIds.has(a.user_id);
    const bIsCoInstr = coInstructorIds.has(b.user_id);
    if (aIsCoInstr && !bIsCoInstr) return -1;
    if (!aIsCoInstr && bIsCoInstr) return 1;

    if (isExternal) return 0;

    // Encadrant team members (member_status "Encadrant") before regular participants.
    // A diving qualification alone does not make someone an encadrant of the outing.
    const aIsInstructor = a.profile?.member_status === "Encadrant";
    const bIsInstructor = b.profile?.member_status === "Encadrant";
    if (aIsInstructor && !bIsInstructor) return -1;
    if (!aIsInstructor && bIsInstructor) return 1;
    return 0;
  });

  return (
    <Layout>
      <section className="py-8">
        <div className="container mx-auto px-4 max-w-3xl">
          {/* Hero image of the location */}
          <div className="relative mb-6 rounded-xl overflow-hidden shadow-elevated">
            <div className="h-56 md:h-72">
              <img
                src={locationPhoto || "https://images.unsplash.com/photo-1682687220742-aba13b6e50ba?w=1200&auto=format&fit=crop&q=60"}
                alt={outing.location_details?.name || outing.location}
                className="h-full w-full object-cover"
                onError={(e) => {
                  const target = e.target as HTMLImageElement;
                  target.src = "https://images.unsplash.com/photo-1682687220742-aba13b6e50ba?w=1200&auto=format&fit=crop&q=60";
                }}
              />
            </div>
            <div className="absolute inset-0 bg-gradient-to-t from-background via-background/40 to-transparent" />
            <div className="absolute bottom-4 left-4 right-4">
              <div className="flex flex-wrap items-center gap-2 mb-2">
                <Badge variant="secondary">{outing.outing_type}</Badge>
                {isExternal && <ExternalOutingBadge />}
                {outing.is_staff_only && (
                  <Badge className="bg-amber-500 text-white">PRIVÉ STAFF</Badge>
                )}
                {outing.is_invite_only && (
                  <Badge className="bg-violet-600 text-white">SUR INVITATION</Badge>
                )}
                {isPast && <Badge variant="outline" className="bg-background/80">Terminée</Badge>}
                {isFull && !isPast && <Badge variant="destructive">Complet</Badge>}
              </div>
              <h1 className="text-2xl md:text-3xl font-bold text-foreground">{outing.title}</h1>
            </div>
          </div>

          <ExternalOutingBanner outing={outing} />

          {/* Info bar */}
          <Card className="shadow-card mb-6">
            <CardContent className="p-4">
              <div className="flex flex-wrap gap-4 text-sm">
                <div className="flex items-center gap-2">
                  <Calendar className="h-4 w-4 text-primary" />
                  {format(new Date(outing.date_time), "EEEE d MMMM yyyy", { locale: fr })}
                </div>
                <div className="flex items-center gap-2">
                  <Clock className="h-4 w-4 text-primary" />
                  {format(new Date(outing.date_time), "HH'h'mm", { locale: fr })}
                  {outing.end_date && <> → {format(new Date(outing.end_date), "HH'h'mm", { locale: fr })}</>}
                </div>
                <div className="flex items-center gap-2">
                  <MapPin className="h-4 w-4 text-primary" />
                  {outing.location_id ? (
                    <Link
                      to={`/location/${outing.location_id}`}
                      className="hover:text-primary hover:underline transition-colors"
                    >
                      {outing.location_details?.name || outing.location}
                    </Link>
                  ) : (
                    <span>{outing.location_details?.name || outing.location}</span>
                  )}
                </div>
              </div>

              {/* Déroulé de la sortie */}
              {(outing.water_entry_time || outing.water_exit_time) && (
                <div className="mt-4 space-y-0 border-t border-border/50 pt-4">
                  {[
                    { label: "RDV", time: format(new Date(outing.date_time), "HH'h'mm", { locale: fr }), color: "bg-primary", desc: "Arrivée & équipement" },
                    ...(outing.water_entry_time ? [{ label: "Mise à l'eau", time: outing.water_entry_time.slice(0, 5).replace(":", "h"), color: "bg-cyan-500", desc: "Début de session" }] : []),
                    ...(outing.water_exit_time ? [(() => {
                      const waterDuration = formatWaterDuration(outing.water_entry_time, outing.water_exit_time);
                      return { label: "Sortie de l'eau", time: outing.water_exit_time.slice(0, 5).replace(":", "h"), color: "bg-blue-500", desc: waterDuration ? `Fin de session · ${waterDuration} dans l'eau` : "Fin de session" };
                    })()] : []),
                    ...(outing.end_date ? [{ label: "Fin RDV", time: format(new Date(outing.end_date), "HH'h'mm", { locale: fr }), color: "bg-muted-foreground", desc: "Rangement & départ" }] : []),
                  ].map((step, i, arr) => (
                    <div key={step.label} className="flex items-stretch gap-3">
                      <div className="flex flex-col items-center">
                        <div className={`w-2.5 h-2.5 rounded-full mt-1 flex-shrink-0 ${step.color}`} />
                        {i < arr.length - 1 && <div className="w-0.5 flex-1 bg-border my-1" />}
                      </div>
                      <div className={i < arr.length - 1 ? "pb-2" : "pb-0"}>
                        <div className="flex items-baseline gap-2">
                          <span className="font-semibold text-sm text-foreground">{step.time}</span>
                          <span className="text-sm font-medium text-foreground">{step.label}</span>
                        </div>
                        <p className="text-xs text-muted-foreground">{step.desc}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Navigation button */}
              <div className="mt-4 flex gap-2">
                <NavigationButton
                  latitude={locationCoords.latitude}
                  longitude={locationCoords.longitude}
                  mapsUrl={locationCoords.mapsUrl}
                  variant="full"
                />
                {!isExternal && outing.location_id && locationDetails?.max_depth && (
                  <Badge variant="outline" className="gap-1 py-2">
                    <Waves className="h-3 w-3" />
                    Prof. max: {locationDetails.max_depth}m
                  </Badge>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Description */}
          {outing.description && (
            <Card className="shadow-card mb-6">
              <CardContent className="p-6">
                <p className="whitespace-pre-wrap text-foreground">{outing.description}</p>
              </CardContent>
            </Card>
          )}

          {/* 1. Weather summary banner at top */}
          {!isPast && locationCoords.latitude && locationCoords.longitude && (
            <div className="mb-6">
              <WeatherSummaryBanner
                latitude={locationCoords.latitude}
                longitude={locationCoords.longitude}
                outingDate={outing.date_time}
              />
            </div>
          )}

          {/* 2. Registration Card */}
          {!isPast && (
            <Card className="shadow-card mb-6">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Users className="h-5 w-5 text-primary" />
                  Inscription ({confirmedReservations.length}/{outing.max_participants})
                </CardTitle>
              </CardHeader>
              <CardContent>
                {isRegistered ? (
                  <div className="space-y-4">
                    <div className="flex items-center gap-2 text-emerald-600">
                      {isCoInstructor ? <Shield className="h-5 w-5" /> : <UserPlus className="h-5 w-5" />}
                      <span className="font-medium">
                        {needsAcceptance
                          ? "Le référent club vous a ajouté à cette sortie"
                          : userReservation?.status === "en_attente"
                          ? "Vous êtes sur liste d'attente"
                          : isCoInstructor
                            ? "Vous êtes coencadrant(e) de cette sortie"
                            : "Vous êtes inscrit(e) à cette sortie"}
                      </span>
                    </div>
                    {needsAcceptance && (
                      <div className="space-y-3">
                        <p className="text-sm">
                          Votre place sera confirmée (ou mise en liste d'attente si la sortie est complète) après acceptation de l'avertissement.
                        </p>
                        <ExternalTermsCheckbox outing={outing} checked={termsAccepted} onCheckedChange={setTermsAccepted} />
                        <Button
                          variant="ocean"
                          className="w-full"
                          onClick={handleAcceptTerms}
                          disabled={!termsAccepted || createReservation.isPending}
                        >
                          {createReservation.isPending ? "Confirmation..." : "Accepter et confirmer ma place"}
                        </Button>
                      </div>
                    )}
                    {userReservation && <ExternalPaymentBlock outing={outing} reservation={userReservation} />}
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button variant="outline" className="w-full gap-2">
                          <UserMinus className="h-4 w-4" />
                          Annuler mon inscription
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>Annuler votre inscription ?</AlertDialogTitle>
                          <AlertDialogDescription>
                            {externalCancellationNotice(outing, userReservation?.payment_status) ??
                              "Vous pouvez vous réinscrire plus tard si des places sont disponibles."}
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>Retour</AlertDialogCancel>
                          <AlertDialogAction onClick={handleCancel}>
                            Confirmer l'annulation
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>

                    {/* Carpool option — editable after registration */}
                    <div className="border-t pt-3">
                      {showCarpoolEdit ? (
                        <div className="space-y-3">
                          <Label className="flex items-center gap-2 text-sm font-medium">
                            <Car className="h-4 w-4" />
                            Modifier le covoiturage
                          </Label>
                          <RadioGroup
                            value={editCarpoolOption}
                            onValueChange={(v) => setEditCarpoolOption(v as CarpoolOption)}
                            className="space-y-2"
                          >
                            <div className="flex items-center space-x-2">
                              <RadioGroupItem value="none" id="edit-none" />
                              <Label htmlFor="edit-none" className="font-normal">Pas de covoiturage</Label>
                            </div>
                            <div className="flex items-center space-x-2">
                              <RadioGroupItem value="driver" id="edit-driver" />
                              <Label htmlFor="edit-driver" className="font-normal">Je propose des places</Label>
                            </div>
                            <div className="flex items-center space-x-2">
                              <RadioGroupItem value="passenger" id="edit-passenger" />
                              <Label htmlFor="edit-passenger" className="font-normal">Je cherche une place</Label>
                            </div>
                          </RadioGroup>
                          {editCarpoolOption === "driver" && (
                            <div className="space-y-2">
                              <Label className="text-sm">Places disponibles</Label>
                              <div className="flex items-center gap-4">
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="icon"
                                  className="h-9 w-9 rounded-full"
                                  onClick={() => setEditCarpoolSeats(Math.max(1, editCarpoolSeats - 1))}
                                  disabled={editCarpoolSeats <= 1}
                                >
                                  <Minus className="h-4 w-4" />
                                </Button>
                                <span className="text-2xl font-bold w-8 text-center">{editCarpoolSeats}</span>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="icon"
                                  className="h-9 w-9 rounded-full"
                                  onClick={() => setEditCarpoolSeats(Math.min(8, editCarpoolSeats + 1))}
                                  disabled={editCarpoolSeats >= 8}
                                >
                                  <Plus className="h-4 w-4" />
                                </Button>
                              </div>
                            </div>
                          )}
                          <div className="flex gap-2">
                            <Button
                              variant="ocean"
                              size="sm"
                              className="flex-1"
                              onClick={handleCarpoolUpdate}
                              disabled={updateCarpool.isPending}
                            >
                              {updateCarpool.isPending ? "Enregistrement..." : "Enregistrer"}
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setShowCarpoolEdit(false)}
                            >
                              Annuler
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <button
                          className="w-full flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors py-1"
                          onClick={handleOpenCarpoolEdit}
                        >
                          <Car className="h-4 w-4 shrink-0" />
                          <span>
                            {userReservation?.carpool_option === "driver"
                              ? `Je propose ${userReservation.carpool_seats || 1} place(s)`
                              : userReservation?.carpool_option === "passenger"
                                ? "Je cherche une place"
                                : "Pas de covoiturage"}
                          </span>
                          <span className="ml-auto text-xs underline underline-offset-2">Modifier</span>
                        </button>
                      )}
                    </div>
                  </div>
                ) : outing.is_invite_only ? (
                  <p className="text-sm text-muted-foreground">
                    Sortie sur invitation : les inscriptions sont fermées.
                  </p>
                ) : (
                  <div className="space-y-6">
                    {/* Carpool options */}
                    <div className="space-y-3">
                      <Label className="flex items-center gap-2">
                        <Car className="h-4 w-4" />
                        Covoiturage
                      </Label>
                      <RadioGroup
                        value={carpoolOption}
                        onValueChange={handleCarpoolOptionChange}
                        className="space-y-2"
                      >
                        <div className="flex items-center space-x-2">
                          <RadioGroupItem value="none" id="none" />
                          <Label htmlFor="none" className="font-normal">Pas de covoiturage</Label>
                        </div>
                        <div className="flex items-center space-x-2">
                          <RadioGroupItem value="driver" id="driver" />
                          <Label htmlFor="driver" className="font-normal">Je propose des places</Label>
                        </div>
                        <div className="flex items-center space-x-2">
                          <RadioGroupItem value="passenger" id="passenger" />
                          <Label htmlFor="passenger" className="font-normal">Je cherche une place</Label>
                        </div>
                      </RadioGroup>

                      {carpoolOption === "driver" && (
                        <div className="space-y-2 mt-3">
                          <Label>Places disponibles</Label>
                          <div className="flex items-center justify-center gap-4">
                            <Button
                              type="button"
                              variant="outline"
                              size="icon"
                              className="h-12 w-12 rounded-full text-lg"
                              onClick={() => setCarpoolSeats(Math.max(1, carpoolSeats - 1))}
                              disabled={carpoolSeats <= 1}
                            >
                              <Minus className="h-5 w-5" />
                            </Button>
                            <span className="text-3xl font-bold w-12 text-center">
                              {carpoolSeats}
                            </span>
                            <Button
                              type="button"
                              variant="outline"
                              size="icon"
                              className="h-12 w-12 rounded-full text-lg"
                              onClick={() => setCarpoolSeats(Math.min(8, carpoolSeats + 1))}
                              disabled={carpoolSeats >= 8}
                            >
                              <Plus className="h-5 w-5" />
                            </Button>
                          </div>
                          <p className="text-xs text-center text-muted-foreground">
                            Maximum 8 places
                          </p>
                        </div>
                      )}
                    </div>

                    {isExternal && (
                      <ExternalTermsCheckbox outing={outing} checked={termsAccepted} onCheckedChange={setTermsAccepted} />
                    )}

                    {ownLicenseMissing && (
                      <p className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
                        Une licence active est requise pour vous inscrire. Déposez votre licence depuis votre profil, rubrique « Ma licence ».
                      </p>
                    )}
                    <Button
                      variant="ocean"
                      className="w-full gap-2"
                      onClick={handleRegister}
                      disabled={createReservation.isPending || (isExternal && !termsAccepted)}
                    >
                      <UserPlus className="h-4 w-4" />
                      {createReservation.isPending
                        ? "Inscription..."
                        : isFull
                          ? "S'inscrire en liste d'attente"
                          : "S'inscrire"}
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {/* Fiche Sécurité - Available to all (documents du club : sans objet pour un prestataire) */}
          {!isExternal && (
          <Card className="shadow-card mb-6">
            <CardContent className="pt-6 space-y-3">
              <Button
                variant="outline"
                className="w-full gap-2"
                onClick={() => {
                  const link = document.createElement('a');
                  link.href = '/files/Fiche sécurité.pdf';
                  link.download = 'Fiche_Securite_Apnee.pdf';
                  document.body.appendChild(link);
                  link.click();
                  document.body.removeChild(link);
                }}
              >
                <Download className="h-4 w-4" />
                Télécharger la Fiche Sécurité Apnée
              </Button>
            </CardContent>
          </Card>
          )}

          {/* En cas d'accident — encadrants uniquement */}
          {isEncadrant && (
            <Card className="shadow-card mb-6 border-red-300 dark:border-red-800">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-red-700 dark:text-red-400">
                  <AlertTriangle className="h-5 w-5" />
                  En cas d'accident
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-sm text-muted-foreground">
                  Procédure à respecter (sécuriser, compte-rendu, déclarations FSGT/SDJES…)
                  et déclarations d'accident pour les encadrants.
                </p>
                <Link to="/security?tab=accident">
                  <Button variant="outline" className="w-full gap-2 border-red-300 text-red-700 hover:bg-red-50 dark:border-red-800 dark:text-red-400 dark:hover:bg-red-950/30">
                    <Shield className="h-4 w-4" />
                    Voir la procédure & les déclarations
                  </Button>
                </Link>
              </CardContent>
            </Card>
          )}

          {/* 3. Participants list - enriched with instructor icons, organizer highlighted, apnea levels & depth */}
          <Card className="shadow-card mb-6">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Users className="h-5 w-5 text-primary" />
                Participants confirmés ({confirmedReservations.length}/{outing.max_participants})
              </CardTitle>
            </CardHeader>
            <CardContent>
              {sortedConfirmed.length === 0 ? (
                <p className="text-center text-muted-foreground py-4">Aucun inscrit pour le moment</p>
              ) : (
                <div className="space-y-2">
                  {sortedConfirmed.map((reservation) => {
                    const profile = reservation.profile;
                    const initials = profile ? `${profile.first_name?.[0] ?? ""}${profile.last_name?.[0] ?? ""}` : "?";
                    const isReferent = isExternal && reservation.user_id === organizerId;
                    const isOrg = !isExternal && reservation.user_id === organizerId;
                    const isCoInstr = coInstructorIds.has(reservation.user_id);
                    const levelInfo = apneaLevelMap.get(profile?.apnea_level ?? "");
                    // Encadrant marker = team membership (organizer, co-encadrant, or
                    // member_status "Encadrant"), NOT merely holding an instructor-level
                    // diving qualification (e.g. a BPJEPS holder who is a simple member).
                    const isInstructor = !isExternal && (isOrg || isCoInstr || profile?.member_status === "Encadrant");
                    const depth = !isExternal && !isInstructor ? extractDepth(levelInfo?.prerogatives ?? null) : null;

                    return (
                      <div
                        key={reservation.id}
                        className={`flex items-center gap-3 rounded-lg border p-3 ${
                          isOrg || isCoInstr
                            ? "border-amber-300 bg-amber-50 dark:bg-amber-950/20 dark:border-amber-700"
                            : "border-border bg-muted/30"
                        }`}
                      >
                        <button
                          type="button"
                          className="relative focus:outline-none"
                          onClick={() => profile && setZoomedParticipant({
                            firstName: profile.first_name ?? "",
                            lastName: profile.last_name ?? "",
                            avatarUrl: profile.avatar_url ?? null,
                          })}
                        >
                          <Avatar className="h-10 w-10 transition-opacity hover:opacity-80">
                            <AvatarImage src={profile?.avatar_url ?? undefined} />
                            <AvatarFallback className={`text-sm ${isOrg || isCoInstr ? "bg-amber-200 text-amber-800" : "bg-primary/10 text-primary"}`}>
                              {initials}
                            </AvatarFallback>
                          </Avatar>
                          {(isOrg || isCoInstr || isInstructor) && (
                            <div className="absolute -bottom-1 -right-1 h-5 w-5 rounded-full bg-amber-500 flex items-center justify-center shadow-sm" title="Encadrant">
                              <Shield className="h-3 w-3 text-white" />
                            </div>
                          )}
                        </button>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <p className="font-medium text-foreground truncate">
                              {formatFullName(profile?.first_name, profile?.last_name)}
                            </p>
                            {isReferent && (
                              <Badge variant="outline" className="text-[10px] px-1.5 py-0">Référent club</Badge>
                            )}
                            {isOrg && (
                              <Badge className="bg-amber-500 text-white text-[10px] px-1.5 py-0">Organisateur</Badge>
                            )}
                            {isCoInstr && !isOrg && (
                              <Badge className="bg-amber-500 text-white text-[10px] px-1.5 py-0">Coencadrant</Badge>
                            )}
                            {missingLicenseIds?.has(reservation.user_id) && (
                              <Badge variant="destructive" className="text-[10px] px-1.5 py-0 gap-1">
                                <AlertTriangle className="h-3 w-3" />
                                Licence manquante
                              </Badge>
                            )}
                          </div>
                          <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                            {profile?.apnea_level && (
                              <Badge variant={isInstructor ? "default" : "outline"} className={`text-xs ${isInstructor ? "bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-900/40 dark:text-amber-300" : ""}`}>
                                {profile.apnea_level}
                              </Badge>
                            )}
                            {depth && (
                              <span className="text-xs text-muted-foreground flex items-center gap-0.5">
                                <ArrowDown className="h-3 w-3" />
                                {depth}
                              </span>
                            )}
                            {reservation.carpool_option === "driver" && (
                              <Badge variant="secondary" className="text-xs gap-1">
                                <Car className="h-3 w-3" />{" "}
                                {(remainingSeatsByDriver.get(reservation.user_id) ?? reservation.carpool_seats)} dispo
                              </Badge>
                            )}
                            {reservation.carpool_option === "passenger" && (
                              bookedPassengerIds.has(reservation.user_id) ? (
                                <Badge variant="secondary" className="text-xs gap-1">
                                  <Car className="h-3 w-3" /> Inscrit covoit.
                                </Badge>
                              ) : (
                                <Badge variant="outline" className="text-xs">Cherche covoit.</Badge>
                              )
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {waitlistedReservations.length > 0 && (
                <div className="mt-4 pt-4 border-t border-border">
                  <p className="text-sm text-muted-foreground mb-2">
                    Liste d'attente ({waitlistedReservations.length})
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {waitlistedReservations.map((reservation, index) => (
                      <Badge key={reservation.id} variant="outline" className="gap-1">
                        <span className="font-semibold text-amber-700">{index + 1}.</span>
                        {reservation.profile?.first_name}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* 4. Carpool Section */}
          <CarpoolSection
            outingId={outing.id}
            userReservation={userReservation}
            isPast={isPast}
            destinationLat={locationCoords.latitude}
            destinationLng={locationCoords.longitude}
            destinationName={outing.location_details?.name}
            outingDateTime={outing.date_time}
          />

          {/* 5. Detailed weather card */}
          {!isPast && locationCoords.latitude && locationCoords.longitude && (
            <div className="mb-6">
              <OutingWeatherCard
                latitude={locationCoords.latitude}
                longitude={locationCoords.longitude}
                outingDate={outing.date_time}
              />
            </div>
          )}

          {/* 6. Maps: Bathymetry + Satellite */}
          {locationCoords.latitude && locationCoords.longitude && (
            <div className="grid gap-6 md:grid-cols-2 mb-6">
              <Card className="shadow-card">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-lg">
                    <Anchor className="h-5 w-5 text-primary" />
                    Carte Marine (Bathymétrie)
                  </CardTitle>
                </CardHeader>
                <CardContent className="p-0 overflow-hidden rounded-b-lg">
                  <MarineMiniMap
                    latitude={locationCoords.latitude}
                    longitude={locationCoords.longitude}
                    siteName={outing.location_details?.name || outing.location}
                    siteId={outing.location_id ?? undefined}
                  />
                  <p className="text-xs text-muted-foreground text-center py-2 px-3">
                    Carte SHOM/IGN – Lignes de profondeur et sondes marines
                  </p>
                </CardContent>
              </Card>

              <Card className="shadow-card">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-lg">
                    <Satellite className="h-5 w-5 text-primary" />
                    Vue Satellite
                  </CardTitle>
                </CardHeader>
                <CardContent className="p-0 overflow-hidden rounded-b-lg">
                  <SatelliteMiniMap
                    latitude={locationCoords.latitude}
                    longitude={locationCoords.longitude}
                    siteName={outing.location_details?.name || outing.location}
                    siteId={outing.location_id ?? undefined}
                  />
                  <p className="text-xs text-muted-foreground text-center py-2 px-3">
                    Vue satellite – Points d'intérêt du site
                  </p>
                </CardContent>
              </Card>
            </div>
          )}
        </div>
      </section>

      <ParticipantPhotoDialog
        participant={zoomedParticipant}
        onClose={() => setZoomedParticipant(null)}
      />
    </Layout>
  );
};

export default OutingView;
