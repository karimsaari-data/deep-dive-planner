import { useState, useEffect } from "react";
import { formatFullName } from "@/lib/formatName";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useQuery } from "@tanstack/react-query";
import { CalendarIcon, Plus, Share2, Check, Copy, ShieldAlert, Car, Minus, Ship, Footprints, MapPin, Users, X, ImagePlus, Loader2, Trash2, Handshake } from "lucide-react";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage, FormDescription } from "@/components/ui/form";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { useCreateOuting, OutingType } from "@/hooks/useOutings";
import ExternalOutingFields from "@/components/outings/external/ExternalOutingFields";
import {
  EMPTY_EXTERNAL_VALUES,
  toExternalColumns,
  validateExternalOuting,
  type ExternalOutingErrors,
} from "@/lib/externalOuting";
import { useExternalProviders } from "@/hooks/useExternalOutings";
import { useMembersForEncadrant } from "@/hooks/useMembersForEncadrant";
import { useLocations } from "@/hooks/useLocations";
import { useBoats } from "@/hooks/useBoats";
import { useAuth } from "@/contexts/AuthContext";
import { useApneaLevels } from "@/hooks/useApneaLevels";
import { useUserRole } from "@/hooks/useUserRole";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

const outingSchema = z.object({
  title: z.string().min(3, "Le titre doit faire au moins 3 caractères").max(100),
  description: z.string().max(1000, "La description ne peut pas dépasser 1000 caractères").optional(),
  date: z.date({ required_error: "La date est requise" }).max(new Date("2030-12-31"), "La date ne peut pas dépasser le 31/12/2030"),
  startTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/, "Format invalide (HH:MM)"),
  prepDuration: z.number().min(0).max(180),
  sessionDuration: z.number().min(15).max(480),
  location_id: z.string().optional(),
  location: z.string().min(3, "Le lieu doit faire au moins 3 caractères").max(200),
  outing_type: z.enum(["Fosse", "Mer", "Piscine", "Étang", "Dépollution"]),
  max_participants: z.number().min(1).max(100),
  is_staff_only: z.boolean().default(false),
  is_invite_only: z.boolean().default(false),
  carpool_option: z.enum(["none", "driver", "passenger"]).default("none"),
  carpool_seats: z.number().min(1).max(8).optional(),
  dive_mode: z.enum(["boat", "shore"]).optional(),
  boat_id: z.string().optional(),
});

type OutingFormData = z.infer<typeof outingSchema>;

// Types de sorties en milieu naturel (où le choix bateau/bord est pertinent)
const NATURAL_ENVIRONMENT_TYPES: OutingType[] = ["Mer", "Étang", "Dépollution"];

interface CreateOutingFormProps {
  prefilledLocationId?: string;
  prefilledLocationName?: string;
  onClose?: () => void;
}

const CreateOutingForm = ({ prefilledLocationId, prefilledLocationName, onClose }: CreateOutingFormProps) => {
  const { user } = useAuth();
  const { isOrganizer, isAdmin, loading: roleLoading } = useUserRole();
  const createOuting = useCreateOuting();
  const { data: locations } = useLocations();
  const { data: boats } = useBoats();
  const { data: apneaLevels } = useApneaLevels();
  const [isDateOpen, setIsDateOpen] = useState(false);
  const [createdOutingId, setCreatedOutingId] = useState<string | null>(null);
  const [showShareDialog, setShowShareDialog] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [userApneaLevel, setUserApneaLevel] = useState<string | null>(null);
  const [encadrementLimit, setMaxParticipantsLimit] = useState<number>(100);
  const [locationOpen, setLocationOpen] = useState(false);
  const [locationSearch, setLocationSearch] = useState(prefilledLocationName || "");
  const [selectedCoInstructors, setSelectedCoInstructors] = useState<{ id: string; first_name: string; last_name: string }[]>([]);
  const [coInstructorSearch, setCoInstructorSearch] = useState("");
  const [coInstructorPickerOpen, setCoInstructorPickerOpen] = useState(false);
  const [selectedInvitees, setSelectedInvitees] = useState<{ id: string; first_name: string; last_name: string }[]>([]);
  const [inviteeSearch, setInviteeSearch] = useState("");
  const [inviteePickerOpen, setInviteePickerOpen] = useState(false);
  const { data: clubMembers } = useMembersForEncadrant();
  const [coverImageUrl, setCoverImageUrl] = useState<string | null>(null);
  const [isUploadingCover, setIsUploadingCover] = useState(false);
  const [isExternal, setIsExternal] = useState(false);
  const [externalValues, setExternalValues] = useState(EMPTY_EXTERNAL_VALUES);
  const [externalErrors, setExternalErrors] = useState<ExternalOutingErrors>({});

  const handleCoverUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      toast.error("Veuillez sélectionner une image");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error("L'image ne doit pas dépasser 5 Mo");
      return;
    }

    setIsUploadingCover(true);
    try {
      const fileExt = file.name.split(".").pop();
      const filePath = `outings/cover-${Date.now()}.${fileExt}`;

      const { error: uploadError } = await supabase.storage
        .from("outings_gallery")
        .upload(filePath, file);
      if (uploadError) throw uploadError;

      const { data: { publicUrl } } = supabase.storage
        .from("outings_gallery")
        .getPublicUrl(filePath);

      setCoverImageUrl(publicUrl);
      toast.success("Image ajoutée");
    } catch (error) {
      console.error("Cover upload error:", error);
      toast.error("Erreur lors de l'upload : " + (error instanceof Error ? error.message : String(error)));
    } finally {
      setIsUploadingCover(false);
      event.target.value = "";
    }
  };

  const { data: allMembers } = useQuery({
    queryKey: ["encadrants-picker"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("id, first_name, last_name")
        .eq("member_status", "Encadrant")
        .order("last_name");
      if (error) throw error;
      return data as { id: string; first_name: string; last_name: string }[];
    },
  });

  const form = useForm<OutingFormData>({
    resolver: zodResolver(outingSchema),
    defaultValues: {
      title: "",
      description: "",
      startTime: "10:00",
      prepDuration: 30,
      sessionDuration: 120,
      location: prefilledLocationName || "",
      location_id: prefilledLocationId || "",
      outing_type: "Mer",
      max_participants: 10,
      is_staff_only: false,
      is_invite_only: false,
      carpool_option: "none",
      carpool_seats: 1,
      dive_mode: undefined,
      boat_id: undefined,
    },
  });

  // Sortie prestataire : le plafond est celui du prestataire, pas celui d'un encadrant du club
  const { data: externalProviders } = useExternalProviders(isExternal);
  const providerCapacity =
    (isExternal && externalProviders?.find((p) => p.id === externalValues.providerId)?.max_participants) || null;
  const maxParticipantsLimit = isExternal ? providerCapacity ?? 100 : encadrementLimit;

  useEffect(() => {
    if (providerCapacity) form.setValue("max_participants", providerCapacity);
  }, [providerCapacity, form]);

  const handleExternalToggle = (checked: boolean) => {
    setIsExternal(checked);
    setExternalErrors({});
    if (checked) {
      form.setValue("is_invite_only", false);
      form.setValue("boat_id", undefined);
      form.setValue("carpool_option", "none");
      setSelectedInvitees([]);
      setSelectedCoInstructors([]);
    } else if (form.getValues("max_participants") > encadrementLimit) {
      form.setValue("max_participants", encadrementLimit);
    }
  };

  const carpoolOption = form.watch("carpool_option");
  const carpoolSeats = form.watch("carpool_seats") || 1;
  const outingType = form.watch("outing_type");
  const diveMode = form.watch("dive_mode");
  const startTime = form.watch("startTime");
  const prepDuration = form.watch("prepDuration");
  const sessionDuration = form.watch("sessionDuration");

  const addMinutes = (time: string, minutes: number): string => {
    const [h, m] = time.split(":").map(Number);
    const total = h * 60 + m + minutes;
    return `${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
  };

  const formatDuration = (minutes: number): string => {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    if (h === 0) return `${m} min`;
    if (m === 0) return `${h} h`;
    return `${h} h ${String(m).padStart(2, "0")}`;
  };

  const waterEntryTime = addMinutes(startTime || "10:00", prepDuration ?? 30);
  const waterExitTime = addMinutes(waterEntryTime, sessionDuration ?? 120);
  const endTime = addMinutes(waterExitTime, 30);

  // Check if current outing type requires boat/shore selection
  const isNaturalEnvironment = NATURAL_ENVIRONMENT_TYPES.includes(outingType as OutingType);

  // Reset dive_mode and boat_id when switching to non-natural environment
  useEffect(() => {
    if (!isNaturalEnvironment) {
      form.setValue("dive_mode", undefined);
      form.setValue("boat_id", undefined);
    }
  }, [isNaturalEnvironment, form]);

  // Calculate the effective participant limit: organizer level + co-instructors (mirrors DB trigger).
  // Organizers and admins (BP) have no certification-based limit.
  useEffect(() => {
    const recalculateLimit = async () => {
      if (!user?.id || !apneaLevels || roleLoading) return;

      if (isOrganizer || isAdmin) {
        setMaxParticipantsLimit(100);
        return;
      }

      const currentSeasonYear = new Date().getMonth() >= 8
        ? new Date().getFullYear() + 1
        : new Date().getFullYear();

      const getLimitForUserId = async (userId: string): Promise<number | null> => {
        const { data: profile } = await supabase
          .from("profiles")
          .select("email")
          .eq("id", userId)
          .single();
        if (!profile?.email) return null;

        const { data: dirEntry } = await supabase
          .from("club_members_directory")
          .select("id")
          .eq("email", profile.email.toLowerCase())
          .single();
        if (!dirEntry?.id) return null;

        const { data: mys } = await supabase
          .from("membership_yearly_status")
          .select("apnea_level")
          .eq("member_id", dirEntry.id)
          .eq("season_year", currentSeasonYear)
          .single();
        if (!mys?.apnea_level) return null;

        const level = apneaLevels.find(l => l.code === mys.apnea_level);
        return level?.max_participants_encadrement ?? null;
      };

      // Get organizer's own limit
      const { data: organizerProfile } = await supabase
        .from("profiles")
        .select("email")
        .eq("id", user.id)
        .single();
      if (!organizerProfile?.email) return;

      const { data: organizerDirEntry } = await supabase
        .from("club_members_directory")
        .select("id")
        .eq("email", organizerProfile.email.toLowerCase())
        .single();
      if (!organizerDirEntry?.id) return;

      const { data: organizerMys } = await supabase
        .from("membership_yearly_status")
        .select("apnea_level")
        .eq("member_id", organizerDirEntry.id)
        .eq("season_year", currentSeasonYear)
        .single();

      if (!organizerMys?.apnea_level) return;
      setUserApneaLevel(organizerMys.apnea_level);

      const organizerLevelInfo = apneaLevels.find(l => l.code === organizerMys.apnea_level);
      const organizerLimit = organizerLevelInfo?.max_participants_encadrement;

      if (!organizerLimit) {
        setMaxParticipantsLimit(100);
        return;
      }

      // Sum co-instructors' limits (mirrors the DB trigger recalculate_outing_max_participants)
      let total = organizerLimit;
      for (const ci of selectedCoInstructors) {
        const ciLimit = await getLimitForUserId(ci.id);
        if (ciLimit != null) {
          total += ciLimit;
        }
      }

      setMaxParticipantsLimit(total);
      const currentMax = form.getValues("max_participants");
      if (!isExternal && currentMax > total) {
        form.setValue("max_participants", total);
      }
    };

    recalculateLimit();
  }, [user, form, apneaLevels, isOrganizer, isAdmin, roleLoading, selectedCoInstructors, isExternal]);

  // Pre-fill location when props change
  useEffect(() => {
    if (prefilledLocationId && prefilledLocationName) {
      form.setValue("location_id", prefilledLocationId);
      form.setValue("location", prefilledLocationName);
      setLocationSearch(prefilledLocationName);
    }
  }, [prefilledLocationId, prefilledLocationName, form]);

  const selectedLocationId = form.watch("location_id");

  const filteredLocations = (locations || []).filter((l) => {
    if (!locationSearch) return true;
    const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
    return norm(l.name).includes(norm(locationSearch));
  });

  const onSubmit = (data: OutingFormData) => {
    if (isExternal) {
      const errors = validateExternalOuting(externalValues, data.date);
      setExternalErrors(errors);
      if (Object.keys(errors).length > 0) {
        toast.error("Vérifiez les informations du prestataire");
        return;
      }
    }

    const startDateTime = new Date(data.date);
    const [startHours, startMinutes] = data.startTime.split(":").map(Number);
    startDateTime.setHours(startHours, startMinutes);

    const computedWaterEntry = addMinutes(data.startTime, data.prepDuration);
    const computedWaterExit = addMinutes(computedWaterEntry, data.sessionDuration);
    const computedEnd = addMinutes(computedWaterExit, 30);

    const endDateTime = new Date(data.date);
    const [endH, endM] = computedEnd.split(":").map(Number);
    endDateTime.setHours(endH, endM);

    createOuting.mutate(
      {
        title: data.title,
        description: data.description || undefined,
        date_time: startDateTime.toISOString(),
        end_date: endDateTime.toISOString(),
        water_entry_time: computedWaterEntry + ":00",
        water_exit_time: computedWaterExit + ":00",
        location: data.location,
        location_id: data.location_id || undefined,
        outing_type: data.outing_type as OutingType,
        max_participants: data.max_participants,
        organizer_id: user?.id,
        is_staff_only: data.is_staff_only,
        is_invite_only: data.is_invite_only,
        participant_ids: data.is_invite_only
          ? selectedInvitees
              .map((m) => m.id)
              .filter((id) => !selectedCoInstructors.some((c) => c.id === id))
          : undefined,
        carpool_option: data.carpool_option,
        carpool_seats: data.carpool_seats,
        dive_mode: isNaturalEnvironment ? data.dive_mode : undefined,
        boat_id: isNaturalEnvironment && data.dive_mode === "boat" ? data.boat_id : undefined,
        ...(isExternal && {
          cover_image_url: coverImageUrl,
          external: { ...toExternalColumns(externalValues), helloasso_url: externalValues.helloassoUrl.trim() || null, rate_id: externalValues.rateId || null },
        }),
      },
      {
        onSuccess: async (newOuting) => {
          form.reset();
          if (newOuting?.id) {
            if (coverImageUrl && !isExternal) {
              await supabase
                .from("outings")
                .update({ cover_image_url: coverImageUrl })
                .eq("id", newOuting.id);
            }
            if (selectedCoInstructors.length > 0) {
              await supabase.from("outing_co_instructors").insert(
                selectedCoInstructors.map((ci) => ({ outing_id: newOuting.id, user_id: ci.id }))
              );
              await supabase.from("reservations").upsert(
                selectedCoInstructors.map((ci) => ({ outing_id: newOuting.id, user_id: ci.id, status: "confirmé" })),
                { onConflict: "outing_id,user_id", ignoreDuplicates: false }
              );
            }
            setSelectedCoInstructors([]);
            setSelectedInvitees([]);
            setCoverImageUrl(null);
            setIsExternal(false);
            setExternalValues(EMPTY_EXTERNAL_VALUES);
            setCreatedOutingId(newOuting.id);
            setShowShareDialog(true);
          }
          onClose?.();
        },
      }
    );
  };

  const getShareLink = () => {
    return `${window.location.origin}/outing/${createdOutingId}`;
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(getShareLink());
      setLinkCopied(true);
      toast.success("Lien copié !");
      setTimeout(() => setLinkCopied(false), 2000);
    } catch {
      toast.error("Impossible de copier le lien");
    }
  };

  const handleCloseShareDialog = () => {
    setShowShareDialog(false);
    setCreatedOutingId(null);
    setLinkCopied(false);
  };

  return (
    <Card className="shadow-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Plus className="h-5 w-5 text-primary" />
          Créer une nouvelle sortie
        </CardTitle>
      </CardHeader>
      <CardContent>
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(onSubmit, () => {
              // Afficher toutes les erreurs d'un coup, y compris celles du bloc prestataire
              if (isExternal) setExternalErrors(validateExternalOuting(externalValues, form.getValues("date")));
            })}
            className="space-y-4"
          >
            {/* Sortie confiée à un prestataire externe */}
            <div className={cn("space-y-4 rounded-lg border p-4", isExternal ? "border-2 border-orange-500" : "border-border bg-muted/30")}>
              <div className="flex items-center justify-between gap-4">
                <div className="space-y-0.5">
                  <Label htmlFor="is-external" className="flex items-center gap-2 text-base">
                    <Handshake className="h-4 w-4 text-orange-600" />
                    Sortie prestataire
                  </Label>
                  <p className="text-sm text-muted-foreground">
                    Encadrée et assurée par un prestataire externe, pas par le club
                  </p>
                </div>
                <Switch id="is-external" checked={isExternal} onCheckedChange={handleExternalToggle} />
              </div>
              {isExternal && (
                <>
                  <ExternalOutingFields
                    values={externalValues}
                    onChange={setExternalValues}
                    errors={externalErrors}
                    canManageRates={isOrganizer || isAdmin}
                    maxParticipants={form.watch("max_participants")}
                  outingDate={form.watch("date")}
                  />
                  <p className="text-sm text-muted-foreground">
                    Vous serez « référent club (inscriptions) », pas encadrant. Vous n'êtes pas inscrit d'office : inscrivez-vous comme les autres si vous participez.
                  </p>
                </>
              )}
            </div>

            <FormField
              control={form.control}
              name="title"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Titre</FormLabel>
                  <FormControl>
                    <Input placeholder="Sortie en mer - Calanques" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="description"
              render={({ field }) => (
                <FormItem>
                  <div className="flex justify-between items-baseline">
                    <FormLabel>Description (optionnel)</FormLabel>
                    <span className="text-xs text-muted-foreground">
                      {(field.value?.length ?? 0)}/1000
                    </span>
                  </div>
                  <FormControl>
                    <Textarea
                      placeholder="Détails de la sortie..."
                      className="resize-none"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* Image de couverture (optionnelle) */}
            <FormItem>
              <FormLabel>Image de la sortie (optionnel)</FormLabel>
              <FormDescription className="text-xs">
                Si vide, la photo du lieu sera utilisée.
              </FormDescription>
              {coverImageUrl ? (
                <div className="relative mt-1 overflow-hidden rounded-lg border border-border">
                  <img src={coverImageUrl} alt="Aperçu" className="h-36 w-full object-cover" />
                  <Button
                    type="button"
                    variant="destructive"
                    size="icon"
                    className="absolute top-2 right-2 h-8 w-8"
                    onClick={() => setCoverImageUrl(null)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ) : (
                <label
                  className={cn(
                    "mt-1 flex h-24 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border bg-muted/30 text-sm text-muted-foreground transition-colors hover:bg-muted/50",
                    isUploadingCover && "pointer-events-none opacity-60"
                  )}
                >
                  {isUploadingCover ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : (
                    <ImagePlus className="h-5 w-5" />
                  )}
                  <span>{isUploadingCover ? "Envoi..." : "Ajouter une image (max 5 Mo)"}</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={handleCoverUpload}
                    disabled={isUploadingCover}
                  />
                </label>
              )}
            </FormItem>

            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                control={form.control}
                name="date"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Date</FormLabel>
                    <Popover open={isDateOpen} onOpenChange={setIsDateOpen}>
                      <PopoverTrigger asChild>
                        <FormControl>
                          <Button
                            variant="outline"
                            className={cn(
                              "w-full justify-start text-left font-normal",
                              !field.value && "text-muted-foreground"
                            )}
                          >
                            <CalendarIcon className="mr-2 h-4 w-4" />
                            {field.value
                              ? format(field.value, "PPP", { locale: fr })
                              : "Date"}
                          </Button>
                        </FormControl>
                      </PopoverTrigger>
                      <PopoverContent className="w-auto p-0" align="start">
                        <Calendar
                          mode="single"
                          selected={field.value}
                          onSelect={(date) => {
                            field.onChange(date);
                            setIsDateOpen(false);
                          }}
                          disabled={(date) => {
                            const today = new Date();
                            today.setHours(0, 0, 0, 0);
                            const maxDate = new Date("2030-12-31");
                            return date < today || date > maxDate;
                          }}
                          initialFocus
                          className="pointer-events-auto"
                        />
                      </PopoverContent>
                    </Popover>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="startTime"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Heure de RDV</FormLabel>
                    <FormControl>
                      <Input type="time" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            {/* Durées calculées */}
            <div className="rounded-lg border border-border bg-muted/30 p-4 space-y-4">
              <FormField
                control={form.control}
                name="prepDuration"
                render={({ field }) => (
                  <FormItem>
                    <div className="flex items-center justify-between">
                      <div>
                        <FormLabel>Préparation</FormLabel>
                        <p className="text-xs text-muted-foreground">Échauffement, équipement, briefing</p>
                      </div>
                      <div className="flex items-center gap-3">
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          className="h-8 w-8"
                          onClick={() => field.onChange(Math.max(0, field.value - 15))}
                          disabled={field.value <= 0}
                        >
                          <Minus className="h-4 w-4" />
                        </Button>
                        <span className="w-14 text-center font-semibold">{formatDuration(field.value)}</span>
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          className="h-8 w-8"
                          onClick={() => field.onChange(Math.min(180, field.value + 15))}
                          disabled={field.value >= 180}
                        >
                          <Plus className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="sessionDuration"
                render={({ field }) => (
                  <FormItem>
                    <div className="flex items-center justify-between">
                      <div>
                        <FormLabel>Session dans l'eau</FormLabel>
                        <p className="text-xs text-muted-foreground">Durée de la session d'apnée</p>
                      </div>
                      <div className="flex items-center gap-3">
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          className="h-8 w-8"
                          onClick={() => field.onChange(Math.max(15, field.value - 15))}
                          disabled={field.value <= 15}
                        >
                          <Minus className="h-4 w-4" />
                        </Button>
                        <span className="w-14 text-center font-semibold">{formatDuration(field.value)}</span>
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          className="h-8 w-8"
                          onClick={() => field.onChange(Math.min(480, field.value + 15))}
                          disabled={field.value >= 480}
                        >
                          <Plus className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  </FormItem>
                )}
              />

              {/* Timeline déroulé de la sortie */}
              <div className="pt-2 border-t border-border space-y-0">
                {[
                  { label: "RDV", time: startTime || "10:00", color: "bg-primary", desc: "Arrivée & équipement" },
                  { label: "Mise à l'eau", time: waterEntryTime, color: "bg-cyan-500", desc: `Après ${formatDuration(prepDuration ?? 30)} de préparation` },
                  { label: "Sortie de l'eau", time: waterExitTime, color: "bg-blue-500", desc: `Session ${formatDuration(sessionDuration ?? 120)}` },
                  { label: "Fin RDV", time: endTime, color: "bg-muted-foreground", desc: "Rangement & départ" },
                ].map((step, i, arr) => (
                  <div key={step.label} className="flex items-stretch gap-3">
                    <div className="flex flex-col items-center">
                      <div className={`w-2.5 h-2.5 rounded-full mt-1 ${step.color}`} />
                      {i < arr.length - 1 && <div className="w-0.5 flex-1 bg-border my-1" />}
                    </div>
                    <div className={`pb-3 ${i === arr.length - 1 ? "pb-0" : ""}`}>
                      <div className="flex items-baseline gap-2">
                        <span className="font-semibold text-sm text-foreground">{step.time}</span>
                        <span className="text-sm font-medium text-foreground">{step.label}</span>
                      </div>
                      <p className="text-xs text-muted-foreground">{step.desc}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <FormField
              control={form.control}
              name="location"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Lieu</FormLabel>
                  <FormControl>
                    <div className="relative">
                      <MapPin className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground pointer-events-none" />
                      <Input
                        placeholder="Calanque de Sormiou..."
                        value={locationSearch}
                        autoComplete="off"
                        className="pl-9 pr-8"
                        onChange={(e) => {
                          const val = e.target.value;
                          setLocationSearch(val);
                          field.onChange(val);
                          form.setValue("location_id", "");
                          setLocationOpen(true);
                        }}
                        onFocus={() => setLocationOpen(true)}
                        onBlur={() => setTimeout(() => setLocationOpen(false), 150)}
                      />
                      {selectedLocationId && (
                        <Check className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-primary pointer-events-none" />
                      )}
                      {locationOpen && filteredLocations.length > 0 && (
                        <div className="absolute left-0 right-0 top-full mt-1 z-50 rounded-md border border-border bg-popover shadow-md max-h-52 overflow-y-auto">
                          {filteredLocations.map((loc) => (
                            <button
                              key={loc.id}
                              type="button"
                              className={cn(
                                "w-full text-left px-3 py-2 text-sm hover:bg-accent transition-colors",
                                selectedLocationId === loc.id && "bg-accent/50 font-medium"
                              )}
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => {
                                setLocationSearch(loc.name);
                                field.onChange(loc.name);
                                form.setValue("location_id", loc.id);
                                setLocationOpen(false);
                              }}
                            >
                              {loc.name}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                control={form.control}
                name="outing_type"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Type de sortie</FormLabel>
                    <Select onValueChange={field.onChange} defaultValue={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder="Sélectionner un type" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value="Mer">Mer</SelectItem>
                        <SelectItem value="Piscine">Piscine</SelectItem>
                        <SelectItem value="Dépollution">Dépollution</SelectItem>
                        <SelectItem value="Fosse">Fosse</SelectItem>
                        <SelectItem value="Étang">Étang</SelectItem>
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="max_participants"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Places maximum</FormLabel>
                    <FormControl>
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          onClick={() => field.onChange(Math.max(1, field.value - 1))}
                        >
                          -
                        </Button>
                        <Input
                          type="number"
                          min={1}
                          max={maxParticipantsLimit}
                          className="w-20 text-center"
                          {...field}
                          onChange={(e) => {
                            const value = parseInt(e.target.value) || 1;
                            field.onChange(Math.min(maxParticipantsLimit, Math.max(1, value)));
                          }}
                        />
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          onClick={() => field.onChange(Math.min(maxParticipantsLimit, field.value + 1))}
                        >
                          +
                        </Button>
                      </div>
                    </FormControl>
                    {providerCapacity && (
                      <FormDescription className="text-xs text-muted-foreground">
                        {providerCapacity} participants maximum, prestataire non compris
                      </FormDescription>
                    )}
                    {!isExternal && userApneaLevel && maxParticipantsLimit < 100 && (
                      <FormDescription className="text-xs text-muted-foreground">
                        Limité à {maxParticipantsLimit} participant{maxParticipantsLimit > 1 ? "s" : ""}
                        {selectedCoInstructors.length > 0
                          ? " (encadrement combiné)"
                          : ` pour votre niveau (${userApneaLevel})`}
                      </FormDescription>
                    )}
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            {/* Carpool option (le référent d'une sortie prestataire n'est pas inscrit d'office) */}
            {!isExternal && (
            <div className="rounded-lg border border-border bg-muted/30 p-4 space-y-4">
              <div className="flex items-center gap-2">
                <Car className="h-5 w-5 text-primary" />
                <span className="font-medium">Covoiturage</span>
              </div>

              <FormField
                control={form.control}
                name="carpool_option"
                render={({ field }) => (
                  <FormItem>
                    <FormControl>
                      <Select
                        onValueChange={(value) => {
                          field.onChange(value);
                          if (value === "driver") {
                            form.setValue("carpool_seats", 1);
                          }
                        }}
                        value={field.value}
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">Pas de covoiturage</SelectItem>
                          <SelectItem value="driver">Je peux véhiculer des personnes</SelectItem>
                          <SelectItem value="passenger">Je cherche une place</SelectItem>
                        </SelectContent>
                      </Select>
                    </FormControl>
                  </FormItem>
                )}
              />

              {carpoolOption === "driver" && (
                <div className="space-y-2">
                  <FormLabel>Nombre de places disponibles</FormLabel>
                  <div className="flex items-center justify-center gap-4">
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="h-12 w-12 rounded-full"
                      onClick={() => form.setValue("carpool_seats", Math.max(1, carpoolSeats - 1))}
                      disabled={carpoolSeats <= 1}
                    >
                      <Minus className="h-5 w-5" />
                    </Button>
                    <span className="text-3xl font-bold w-12 text-center">{carpoolSeats}</span>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="h-12 w-12 rounded-full"
                      onClick={() => form.setValue("carpool_seats", Math.min(8, carpoolSeats + 1))}
                      disabled={carpoolSeats >= 8}
                    >
                      <Plus className="h-5 w-5" />
                    </Button>
                  </div>
                </div>
              )}
            </div>
            )}

            {/* Dive Mode - Only for natural environment outings */}
            {isNaturalEnvironment && (
              <div className="rounded-lg border border-border bg-muted/30 p-4 space-y-4">
                <div className="flex items-center gap-2">
                  <Ship className="h-5 w-5 text-primary" />
                  <span className="font-medium">Mode de départ</span>
                </div>

                <FormField
                  control={form.control}
                  name="dive_mode"
                  render={({ field }) => (
                    <FormItem>
                      <FormControl>
                        <RadioGroup
                          value={field.value || ""}
                          onValueChange={(value) => {
                            field.onChange(value);
                            if (value !== "boat") {
                              form.setValue("boat_id", undefined);
                            }
                          }}
                          className="flex flex-col gap-3"
                        >
                          <div className="flex items-center space-x-3">
                            <RadioGroupItem value="boat" id="dive-boat" />
                            <Label htmlFor="dive-boat" className="flex items-center gap-2 cursor-pointer">
                              <Ship className="h-4 w-4" />
                              Départ Bateau
                            </Label>
                          </div>
                          <div className="flex items-center space-x-3">
                            <RadioGroupItem value="shore" id="dive-shore" />
                            <Label htmlFor="dive-shore" className="flex items-center gap-2 cursor-pointer">
                              <Footprints className="h-4 w-4" />
                              Départ du Bord
                            </Label>
                          </div>
                        </RadioGroup>
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                {diveMode === "boat" && !isExternal && (
                  <FormField
                    control={form.control}
                    name="boat_id"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Choisir le bateau</FormLabel>
                        <Select onValueChange={field.onChange} value={field.value || ""}>
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue placeholder="Sélectionner un bateau" />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            {boats?.map((boat) => (
                              <SelectItem key={boat.id} value={boat.id}>
                                {boat.name} ({boat.capacity} places)
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                )}

                {diveMode === "shore" && !isExternal && (
                  <p className="text-sm text-muted-foreground">
                    Les points de sécurité du site seront utilisés.
                  </p>
                )}
              </div>
            )}

            {/* Staff-only toggle */}
            <FormField
              control={form.control}
              name="is_staff_only"
              render={({ field }) => (
                <FormItem className="flex flex-row items-center justify-between rounded-lg border border-border bg-muted/30 p-4">
                  <div className="space-y-0.5">
                    <FormLabel className="flex items-center gap-2 text-base">
                      <ShieldAlert className="h-4 w-4 text-warning" />
                      Sortie réservée encadrants
                    </FormLabel>
                    <FormDescription>
                      Cette sortie sera invisible pour les membres élèves
                    </FormDescription>
                  </div>
                  <FormControl>
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  </FormControl>
                </FormItem>
              )}
            />

            {!isExternal && (
            <>
            {/* Sortie sur invitation */}
            <FormField
              control={form.control}
              name="is_invite_only"
              render={({ field }) => (
                <FormItem className="rounded-lg border border-border bg-muted/30 p-4 space-y-3">
                  <div className="flex flex-row items-center justify-between">
                    <div className="space-y-0.5">
                      <FormLabel className="flex items-center gap-2 text-base">
                        <Users className="h-4 w-4 text-primary" />
                        Sortie sur invitation
                      </FormLabel>
                      <FormDescription>
                        Les participants choisis sont inscrits d'office. Les autres membres ne peuvent pas s'inscrire.
                      </FormDescription>
                    </div>
                    <FormControl>
                      <Switch checked={field.value} onCheckedChange={field.onChange} />
                    </FormControl>
                  </div>
                  {field.value && (
                    <div className="space-y-3">
                      {selectedInvitees.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {selectedInvitees.map((m) => (
                            <span key={m.id} className="flex items-center gap-1 rounded-full bg-primary/10 px-3 py-1 text-sm text-primary">
                              {formatFullName(m.first_name, m.last_name)}
                              <button type="button" className="tap-area" onClick={() => setSelectedInvitees((prev) => prev.filter((c) => c.id !== m.id))}>
                                <X className="h-3 w-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                      <Popover open={inviteePickerOpen} onOpenChange={setInviteePickerOpen}>
                        <PopoverTrigger asChild>
                          <Button type="button" variant="outline" size="sm" className="w-full">
                            <Plus className="h-4 w-4 mr-2" />
                            Ajouter un participant
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent className="w-72 p-2" align="start">
                          <Input
                            placeholder="Rechercher..."
                            value={inviteeSearch}
                            onChange={(e) => setInviteeSearch(e.target.value)}
                            className="mb-2"
                            autoFocus
                          />
                          <div className="max-h-48 overflow-y-auto space-y-1">
                            {(clubMembers ?? [])
                              .filter(
                                (m) =>
                                  m.id !== user?.id &&
                                  !selectedInvitees.some((c) => c.id === m.id) &&
                                  (inviteeSearch === "" ||
                                    `${m.first_name} ${m.last_name}`.toLowerCase().includes(inviteeSearch.toLowerCase()))
                              )
                              .map((m) => (
                                <button
                                  key={m.id}
                                  type="button"
                                  className="w-full text-left px-2 py-1.5 text-sm rounded hover:bg-muted"
                                  onClick={() => {
                                    setSelectedInvitees((prev) => [...prev, m]);
                                    setInviteeSearch("");
                                  }}
                                >
                                  {formatFullName(m.first_name, m.last_name)}
                                </button>
                              ))}
                          </div>
                        </PopoverContent>
                      </Popover>
                      <p className="text-xs text-muted-foreground">
                        {selectedInvitees.length} invité(s) + organisateur. La capacité est ajustée automatiquement.
                      </p>
                    </div>
                  )}
                </FormItem>
              )}
            />

            {/* Co-encadrants */}
            <div className="rounded-lg border border-border bg-muted/30 p-4 space-y-3">
              <div className="flex items-center gap-2 text-base font-medium">
                <Users className="h-4 w-4 text-primary" />
                Co-encadrants (optionnel)
              </div>
              {selectedCoInstructors.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {selectedCoInstructors.map((ci) => (
                    <span key={ci.id} className="flex items-center gap-1 rounded-full bg-primary/10 px-3 py-1 text-sm text-primary">
                      {formatFullName(ci.first_name, ci.last_name)}
                      <button type="button" className="tap-area" onClick={() => setSelectedCoInstructors((prev) => prev.filter((c) => c.id !== ci.id))}>
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
              <Popover open={coInstructorPickerOpen} onOpenChange={setCoInstructorPickerOpen}>
                <PopoverTrigger asChild>
                  <Button type="button" variant="outline" size="sm" className="w-full">
                    <Plus className="h-4 w-4 mr-2" />
                    Ajouter un co-encadrant
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-72 p-2" align="start">
                  <Input
                    placeholder="Rechercher..."
                    value={coInstructorSearch}
                    onChange={(e) => setCoInstructorSearch(e.target.value)}
                    className="mb-2"
                    autoFocus
                  />
                  <div className="max-h-48 overflow-y-auto space-y-1">
                    {(allMembers ?? [])
                      .filter(
                        (m) =>
                          m.id !== user?.id &&
                          !selectedCoInstructors.some((c) => c.id === m.id) &&
                          (coInstructorSearch === "" ||
                            `${m.first_name} ${m.last_name}`.toLowerCase().includes(coInstructorSearch.toLowerCase()))
                      )
                      .map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          className="w-full text-left px-2 py-1.5 text-sm rounded hover:bg-muted"
                          onClick={() => {
                            setSelectedCoInstructors((prev) => [...prev, m]);
                            setCoInstructorSearch("");
                            setCoInstructorPickerOpen(false);
                          }}
                        >
                          {formatFullName(m.first_name, m.last_name)}
                        </button>
                      ))}
                  </div>
                </PopoverContent>
              </Popover>
            </div>
            </>
            )}

            <Button
              type="submit"
              variant="ocean"
              className="w-full"
              disabled={createOuting.isPending}
            >
              {createOuting.isPending ? "Création..." : "Créer la sortie"}
            </Button>
          </form>
        </Form>
      </CardContent>

      {/* Share Dialog */}
      <Dialog open={showShareDialog} onOpenChange={handleCloseShareDialog}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Share2 className="h-5 w-5 text-primary" />
              Sortie créée !
            </DialogTitle>
            <DialogDescription>
              Partagez le lien de cette sortie sur WhatsApp ou par email.
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-2 mt-4">
            <Input
              readOnly
              value={getShareLink()}
              className="flex-1"
            />
            <Button variant="ocean" size="icon" onClick={handleCopyLink}>
              {linkCopied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            </Button>
          </div>
          <div className="flex gap-2 mt-4">
            <Button
              variant="outline"
              className="flex-1"
              onClick={() => window.open(`https://wa.me/?text=${encodeURIComponent(`Nouvelle sortie ! ${getShareLink()}`)}`, "_blank")}
            >
              Partager sur WhatsApp
            </Button>
            <Button variant="outline" className="flex-1" onClick={handleCloseShareDialog}>
              Fermer
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
};

export default CreateOutingForm;
