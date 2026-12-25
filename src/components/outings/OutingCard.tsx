import { useState } from "react";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { Link } from "react-router-dom";
import { MapPin, Calendar, Users, User, Waves, Droplets, Building, TreePine, Trash2, Clock, Sun, CloudSun, Cloud, Car, Lock, Gauge, Ship } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Minus, Plus } from "lucide-react";
import { Outing, OutingType, useCreateReservation, useCancelReservation, CarpoolOption } from "@/hooks/useOutings";
import { useAuth } from "@/contexts/AuthContext";
import { cn } from "@/lib/utils";
import NavigationButton from "@/components/locations/NavigationButton";
import WeatherBadge from "@/components/weather/WeatherBadge";
import ParticipantPhotoDialog from "@/components/participants/ParticipantPhotoDialog";
import { formatFullName } from "@/lib/formatName";
import { useMissingLicenseUserIds } from "@/hooks/useLicenseStatus";
import ExternalOutingBadge from "@/components/outings/external/ExternalOutingBadge";
import ExternalTermsCheckbox from "@/components/outings/external/ExternalTermsCheckbox";
import { externalCancellationNotice, formatPrice } from "@/lib/externalOuting";

interface CarpoolInfo {
  carpool_count: number;
  available_seats: number;
}

// Default placeholder image
const PLACEHOLDER_IMAGE = "https://images.unsplash.com/photo-1682687220742-aba13b6e50ba?w=800&auto=format&fit=crop&q=60";

const typeIcons: Record<OutingType, typeof Waves> = {
  Fosse: Building,
  Mer: Waves,
  Piscine: Droplets,
  Étang: TreePine,
  Dépollution: Trash2,
};

const weatherIcons: Record<OutingType, typeof Sun> = {
  Fosse: Building,
  Mer: Sun,
  Piscine: Droplets,
  Étang: CloudSun,
  Dépollution: Cloud,
};

const typeColors: Record<OutingType, string> = {
  Fosse: "bg-ocean-deep text-foam",
  Mer: "bg-ocean-light text-foam",
  Piscine: "bg-accent text-accent-foreground",
  Étang: "bg-emerald-600 text-foam",
  Dépollution: "bg-amber-600 text-foam",
};

interface OutingCardProps {
  outing: Outing & { location_details?: { photo_url?: string | null; max_depth?: number | null } | null };
  carpoolInfo?: CarpoolInfo;
}

const OutingCard = ({ outing, carpoolInfo }: OutingCardProps) => {
  const { user } = useAuth();
  const createReservation = useCreateReservation();
  const cancelReservation = useCancelReservation();
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [carpoolOption, setCarpoolOption] = useState<CarpoolOption>("none");
  const [carpoolSeats, setCarpoolSeats] = useState(1);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [selectedParticipant, setSelectedParticipant] = useState<{
    firstName: string;
    lastName: string;
    avatarUrl?: string | null;
  } | null>(null);

  const handleCarpoolOptionChange = (value: CarpoolOption) => {
    setCarpoolOption(value);
    if (value === "driver" && carpoolSeats === 0) {
      setCarpoolSeats(1);
    }
  };

  // Co-instructors have confirmed reservations — confirmed_count already includes them
  const currentParticipants = outing.confirmed_count ?? 0;
  const confirmedParticipants = (outing.reservations ?? [])
    .filter((r) => r.status === "confirmé" && r.profile)
    .map((r) => ({
      userId: r.user_id,
      firstName: r.profile!.first_name,
      lastName: r.profile!.last_name,
      avatarUrl: r.profile!.avatar_url,
      fullName: formatFullName(r.profile!.first_name, r.profile!.last_name),
    }));
  const { data: missingLicenseIds } = useMissingLicenseUserIds(confirmedParticipants.map((p) => p.userId));
  const { data: ownMissingLicense } = useMissingLicenseUserIds(user ? [user.id] : []);
  const ownLicenseMissing = !!user && !!ownMissingLicense?.has(user.id);
  const waitlistedParticipants = (outing.reservations ?? [])
    .filter((r) => r.status === "en_attente" && r.profile)
    .map((r) => ({
      firstName: r.profile!.first_name,
      lastName: r.profile!.last_name,
      avatarUrl: r.profile!.avatar_url,
      fullName: formatFullName(r.profile!.first_name, r.profile!.last_name),
    }));
  const isFull = currentParticipants >= outing.max_participants;
  const userReservation = outing.reservations?.find((r) => r.user_id === user?.id && r.status !== "annulé");
  const isRegistered = !!userReservation;
  const isWaitlisted = userReservation?.status === "en_attente";
  const isExternal = outing.is_external === true;
  const price = Number(outing.price_per_person ?? 0);
  const needsAcceptance = isExternal && isWaitlisted && !userReservation?.external_terms_accepted_at;
  const spotsLeft = outing.max_participants - currentParticipants;
  const waitlistCount = outing.waitlist_count ?? 0;
  const isPOSSLocked = outing.is_poss_locked === true;

  const Icon = typeIcons[outing.outing_type];
  const WeatherIcon = weatherIcons[outing.outing_type];
  const locationPhoto = (outing.location_details as any)?.photo_url || null;
  // Priority: outing's own cover image → location photo → placeholder
  const coverImage = outing.cover_image_url || locationPhoto;
  const locationCoords = {
    latitude: outing.location_details?.latitude,
    longitude: outing.location_details?.longitude,
    mapsUrl: outing.location_details?.maps_url,
  };

  const handleRegister = () => {
    if (!user) return;
    createReservation.mutate(
      { outingId: outing.id, carpoolOption, carpoolSeats, externalTermsAccepted: termsAccepted },
      {
        onSuccess: () => {
          setIsDialogOpen(false);
          setCarpoolOption("none");
          setCarpoolSeats(0);
          setTermsAccepted(false);
        },
      }
    );
  };

  const handleCancel = () => {
    const notice = externalCancellationNotice(outing, userReservation?.payment_status);
    if (notice && !window.confirm(`Annuler votre inscription ?\n\n${notice}`)) return;
    cancelReservation.mutate(outing.id);
  };

  const displayLocation = outing.location_details?.name || outing.location;

  return (
    <Card className="group overflow-hidden shadow-card transition-all duration-300 hover:shadow-elevated animate-fade-in">
      {/* Location photo header */}
      <div className="relative h-32 overflow-hidden">
        <img
          src={coverImage || PLACEHOLDER_IMAGE}
          alt={displayLocation}
          className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-110"
          loading="lazy"
          onError={(e) => {
            const target = e.target as HTMLImageElement;
            target.src = PLACEHOLDER_IMAGE;
          }}
        />
        <div className="absolute inset-0 bg-gradient-to-t from-background/90 via-background/30 to-transparent" />
        <div className={cn("absolute top-3 left-3 flex h-10 w-10 items-center justify-center rounded-xl shadow-lg", typeColors[outing.outing_type])}>
          <Icon className="h-5 w-5" />
        </div>
        <div className="absolute top-3 right-3 flex max-w-[75%] flex-wrap items-center justify-end gap-2">
          {isExternal && <ExternalOutingBadge className="shadow-lg" />}
          {isPOSSLocked && (
            <Badge className="bg-amber-600 text-white text-xs shadow-lg gap-1">
              <Lock className="h-3 w-3" />
              POSS Verrouillé
            </Badge>
          )}
          {outing.is_staff_only && (
            <Badge className="bg-amber-500 text-white text-xs shadow-lg">
              PRIVÉ STAFF
            </Badge>
          )}
          {outing.is_invite_only && (
            <Badge className="bg-violet-600 text-white text-xs shadow-lg">
              SUR INVITATION
            </Badge>
          )}
          {outing.dive_mode === "boat" && (
            <Badge className="bg-sky-700 text-white text-xs shadow-lg gap-1">
              <Ship className="h-3 w-3" />
              Bateau
            </Badge>
          )}
          <Badge variant="secondary" className="text-xs shadow-lg">
            {outing.outing_type}
          </Badge>
        </div>
      </div>

      <CardContent className="p-5 -mt-6 relative">
        <div className="mb-4">
          <h3 className="font-semibold text-foreground text-lg">{outing.title}</h3>
        </div>

        {outing.outing_type === "Mer" && locationCoords.latitude && locationCoords.longitude && (
          <div className="mb-3 -mx-1">
            <WeatherBadge
              latitude={locationCoords.latitude}
              longitude={locationCoords.longitude}
              outingDate={outing.date_time}
            />
          </div>
        )}

        {outing.description && (
          <p className="mb-4 text-sm text-muted-foreground line-clamp-2">
            {outing.description}
          </p>
        )}

        <div className="space-y-2 text-sm">
          <div className="flex items-center gap-2 text-muted-foreground">
            <Calendar className="h-4 w-4 text-primary" />
            <span>
              {format(new Date(outing.date_time), "EEEE d MMMM yyyy", { locale: fr })}
            </span>
          </div>

          <div className="flex items-center gap-2 text-muted-foreground">
            <Clock className="h-4 w-4 text-primary" />
            <span>
              {format(new Date(outing.date_time), "HH'h'mm", { locale: fr })}
              {outing.end_date && (
                <> → {format(new Date(outing.end_date), "HH'h'mm", { locale: fr })}</>
              )}
            </span>
          </div>

          <div className="flex items-center gap-2 text-muted-foreground">
            <MapPin className="h-4 w-4 text-primary" />
            {outing.location_id ? (
              <Link 
                to={`/location/${outing.location_id}`} 
                className="tap-link flex-1 !justify-start hover:text-primary hover:underline transition-colors"
              >
                {displayLocation}
              </Link>
            ) : (
              <span className="flex-1">{displayLocation}</span>
            )}
            <NavigationButton 
              latitude={locationCoords.latitude}
              longitude={locationCoords.longitude}
              mapsUrl={locationCoords.mapsUrl}
              variant="icon"
            />
          </div>

          {isExternal && (
            <div className="rounded-md border border-orange-400 bg-orange-50 p-2 text-xs text-orange-950 dark:bg-orange-950/30 dark:text-orange-100">
              <p className="font-semibold">Encadrée par {outing.provider_name}, pas par le club</p>
              <p>Non couverte par l'assurance de l'association</p>
              {price > 0 && <p className="mt-1 font-semibold">{formatPrice(price)} par personne</p>}
            </div>
          )}

          {isExternal && outing.organizer && (
            <div className="flex items-center gap-2 text-muted-foreground">
              <User className="h-4 w-4 text-primary" />
              <span>Référent club : {formatFullName(outing.organizer.first_name, outing.organizer.last_name)}</span>
            </div>
          )}

          {!isExternal && (outing.organizer || (outing.co_instructors && outing.co_instructors.length > 0)) && (
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2 text-muted-foreground">
                <User className="h-4 w-4 text-primary" />
                <span>
                  {[
                    outing.organizer
                      ? formatFullName(outing.organizer.first_name, outing.organizer.last_name)
                      : null,
                    ...(outing.co_instructors ?? []).map((ci) =>
                      ci.profile
                        ? formatFullName(ci.profile.first_name, ci.profile.last_name)
                        : null
                    ),
                  ]
                    .filter(Boolean)
                    .join(" & ")}
                </span>
              </div>
              {/* Display max depth for instructor based on environment (not for pool < 6m) */}
              {outing.outing_type !== "Piscine" && (outing.organizer_max_depth_eaa || outing.organizer_max_depth_eao) && (() => {
                const isOpenWater = outing.outing_type === "Mer" || outing.outing_type === "Étang" || outing.outing_type === "Dépollution";
                const organizerMaxDepth = isOpenWater ? outing.organizer_max_depth_eao : outing.organizer_max_depth_eaa;
                const locationMaxDepth = (outing.location_details as any)?.max_depth;

                // If both organizer and location have max depth, show the minimum (most restrictive)
                const effectiveMaxDepth = organizerMaxDepth && locationMaxDepth
                  ? Math.min(organizerMaxDepth, locationMaxDepth)
                  : organizerMaxDepth || locationMaxDepth;

                return effectiveMaxDepth ? (
                  <div className="flex items-center gap-2 ml-6">
                    <Gauge className="h-4 w-4 text-amber-600" />
                    <span className="text-xs font-medium text-amber-700">
                      Profondeur max : {effectiveMaxDepth}m {isOpenWater ? "(eau ouverte)" : "(eau artificielle)"}
                    </span>
                  </div>
                ) : null;
              })()}
            </div>
          )}

          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-primary" />
            {confirmedParticipants.length > 0 ? (
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className={cn("font-medium cursor-pointer underline decoration-dotted decoration-muted-foreground underline-offset-2", isFull ? "text-destructive" : "text-foreground")}
                  >
                    {currentParticipants}/{outing.max_participants} participants
                  </button>
                </PopoverTrigger>
                <PopoverContent side="bottom" align="start" className="w-auto max-w-[220px] p-3">
                  <p className="text-xs font-medium text-muted-foreground mb-1.5">Participants inscrits</p>
                  <ul className="text-sm space-y-0.5">
                    {confirmedParticipants.map((participant) => (
                      <li key={participant.fullName}>
                        <button
                          type="button"
                          className={cn(
                            "text-left w-full cursor-pointer hover:underline transition-colors",
                            missingLicenseIds?.has(participant.userId) ? "text-destructive" : "hover:text-primary"
                          )}
                          onClick={() =>
                            setSelectedParticipant({
                              firstName: participant.firstName,
                              lastName: participant.lastName,
                              avatarUrl: participant.avatarUrl,
                            })
                          }
                        >
                          {participant.fullName}
                        </button>
                      </li>
                    ))}
                  </ul>
                </PopoverContent>
              </Popover>
            ) : (
              <span className={cn("font-medium", isFull ? "text-destructive" : "text-foreground")}>
                {currentParticipants}/{outing.max_participants} participants
              </span>
            )}
            {!isFull && (
              <span className="text-xs text-muted-foreground">
                ({spotsLeft} place{spotsLeft > 1 ? "s" : ""} restante{spotsLeft > 1 ? "s" : ""})
              </span>
            )}
            {isFull && waitlistCount > 0 && (
              waitlistedParticipants.length > 0 ? (
                <Popover>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      className="text-xs font-medium text-amber-600 cursor-pointer underline decoration-dotted underline-offset-2"
                    >
                      ({waitlistCount} en liste d'attente)
                    </button>
                  </PopoverTrigger>
                  <PopoverContent side="bottom" align="start" className="w-auto max-w-[220px] p-3">
                    <p className="text-xs font-medium text-muted-foreground mb-1.5">Liste d'attente</p>
                    <ol className="text-sm space-y-0.5 list-decimal list-inside">
                      {waitlistedParticipants.map((participant) => (
                        <li key={participant.fullName}>
                          <button
                            type="button"
                            className="text-left cursor-pointer hover:text-primary hover:underline transition-colors"
                            onClick={() =>
                              setSelectedParticipant({
                                firstName: participant.firstName,
                                lastName: participant.lastName,
                                avatarUrl: participant.avatarUrl,
                              })
                            }
                          >
                            {participant.fullName}
                          </button>
                        </li>
                      ))}
                    </ol>
                  </PopoverContent>
                </Popover>
              ) : (
                <span className="text-xs font-medium text-amber-600">
                  ({waitlistCount} en liste d'attente)
                </span>
              )
            )}
          </div>

          {/* Carpool indicator */}
          {carpoolInfo && carpoolInfo.carpool_count > 0 && (
            <div className="flex items-center gap-2 text-sm">
              <Car className="h-4 w-4 text-primary" />
              <span className="text-primary font-medium">
                🚙 {carpoolInfo.carpool_count} voiture{carpoolInfo.carpool_count > 1 ? "s" : ""} dispo
              </span>
              {carpoolInfo.available_seats > 0 && (
                <span className="text-muted-foreground">
                  ({carpoolInfo.available_seats} place{carpoolInfo.available_seats > 1 ? "s" : ""})
                </span>
              )}
            </div>
          )}
        </div>
      </CardContent>

      <CardFooter className="border-t border-border/50 bg-muted/30 p-4">
        {isPOSSLocked ? (
          <div className="flex w-full flex-col items-center gap-2">
            <Badge variant="outline" className="gap-1 bg-amber-100 text-amber-800 border-amber-300">
              <Lock className="h-3 w-3" />
              Inscriptions closes - POSS généré
            </Badge>
            {isRegistered && (
              <p className="text-xs text-muted-foreground">Vous êtes inscrit(e)</p>
            )}
          </div>
        ) : user ? (
          isRegistered ? (
            <div className="flex w-full flex-col gap-2">
              {isWaitlisted && !needsAcceptance && (
                <Badge variant="outline" className="w-fit bg-amber-500/10 text-amber-600">
                  En liste d'attente
                </Badge>
              )}
              {needsAcceptance && (
                <Button variant="ocean" className="w-full" asChild>
                  <Link to={`/outing/${outing.id}`}>Accepter l'avertissement pour confirmer</Link>
                </Button>
              )}
              {isExternal && price > 0 && userReservation?.status === "confirmé" && (userReservation.payment_status ?? "a_regler") === "a_regler" && (
                <Button variant="ocean" className="w-full" asChild>
                  <Link to={`/outing/${outing.id}`}>Régler ma place ({formatPrice(price)})</Link>
                </Button>
              )}
              <Button
                variant="outline"
                className="w-full"
                onClick={handleCancel}
                disabled={cancelReservation.isPending}
              >
                Annuler mon inscription
              </Button>
            </div>
          ) : outing.is_invite_only ? (
            <p className="w-full text-center text-sm text-muted-foreground">
              Sortie sur invitation : inscriptions fermées
            </p>
          ) : (
            <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
              <DialogTrigger asChild>
                <Button variant="ocean" className="w-full">
                  {isFull ? "Liste d'attente" : "S'inscrire"}
                </Button>
              </DialogTrigger>
              <DialogContent className="max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                  <DialogTitle>Inscription à la sortie</DialogTitle>
                </DialogHeader>
                <div className="space-y-4 py-4">
                  <div className="space-y-2">
                    <Label>Covoiturage</Label>
                    <Select
                      value={carpoolOption}
                      onValueChange={handleCarpoolOptionChange}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Pas de covoiturage</SelectItem>
                        <SelectItem value="driver">Je peux véhiculer</SelectItem>
                        <SelectItem value="passenger">Je cherche une place</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {carpoolOption === "driver" && (
                    <div className="space-y-2">
                      <Label>Nombre de places disponibles</Label>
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

                  {isExternal && (
                    <ExternalTermsCheckbox outing={outing} checked={termsAccepted} onCheckedChange={setTermsAccepted} />
                  )}

                  {ownLicenseMissing && (
                    <p className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
                      Une licence active est requise pour vous inscrire. Déposez votre licence depuis votre profil, rubrique « Ma licence ».
                    </p>
                  )}

                  {isFull && (
                    <p className="text-sm text-amber-600">
                      La sortie est complète. Vous serez ajouté à la liste d'attente.
                    </p>
                  )}

                  <Button
                    variant="ocean"
                    className="w-full"
                    onClick={handleRegister}
                    disabled={createReservation.isPending || (isExternal && !termsAccepted)}
                  >
                    {createReservation.isPending
                      ? "Inscription..."
                      : isFull
                        ? "Rejoindre la liste d'attente"
                        : "Confirmer l'inscription"}
                  </Button>
                </div>
              </DialogContent>
            </Dialog>
          )
        ) : (
          <p className="w-full text-center text-sm text-muted-foreground">
            Connectez-vous pour vous inscrire
          </p>
        )}
      </CardFooter>

      <ParticipantPhotoDialog
        participant={selectedParticipant}
        onClose={() => setSelectedParticipant(null)}
      />
    </Card>
  );
};

export default OutingCard;
