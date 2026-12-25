import { useState, useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { CalendarIcon, Pencil, ImagePlus, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useUpdateOuting, Outing, OutingType } from "@/hooks/useOutings";
import { useLocations } from "@/hooks/useLocations";
import { cn } from "@/lib/utils";
import { useUserRole } from "@/hooks/useUserRole";
import { useExternalProviders, useOutingPaymentLink, useOutingProviderCost } from "@/hooks/useExternalOutings";
import ExternalOutingFields from "@/components/outings/external/ExternalOutingFields";
import {
  EMPTY_EXTERNAL_VALUES,
  toExternalColumns,
  validateExternalOuting,
  type ExternalOutingErrors,
  type ExternalOutingValues,
} from "@/lib/externalOuting";

const editOutingSchema = z.object({
  title: z.string().min(3, "Le titre doit faire au moins 3 caractères").max(100),
  description: z.string().max(1000, "La description ne peut pas dépasser 1000 caractères").optional(),
  date: z.date({ required_error: "La date est requise" }).max(new Date("2030-12-31"), "La date ne peut pas dépasser le 31/12/2030"),
  startTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/, "Format invalide (HH:MM)"),
  endTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/, "Format invalide (HH:MM)").optional(),
  waterEntryTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/, "Format invalide (HH:MM)").optional(),
  waterExitTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/, "Format invalide (HH:MM)").optional(),
  location_id: z.string().optional(),
  location: z.string().min(3, "Le lieu doit faire au moins 3 caractères").max(200),
  outing_type: z.enum(["Fosse", "Mer", "Piscine", "Étang", "Dépollution"]),
  max_participants: z.number().min(1).max(100),
});

type EditOutingFormData = z.infer<typeof editOutingSchema>;

// Normalize "HH:MM" or "HH:MM:SS" to "HH:MM" for time inputs
const toHHMM = (t: string | null | undefined): string => {
  if (!t) return "";
  return t.slice(0, 5);
};

// Append seconds for PostgreSQL time columns
const toTimeValue = (t: string | null | undefined): string | null => {
  if (!t) return null;
  return t.length === 5 ? t + ":00" : t;
};

// Add minutes to a "HH:MM" time, wrapping at 24h
const addMinutes = (time: string, minutes: number): string => {
  const [h, m] = time.split(":").map(Number);
  const total = h * 60 + m + minutes;
  return `${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
};

interface EditOutingDialogProps {
  outing: Outing;
}

const EditOutingDialog = ({ outing }: EditOutingDialogProps) => {
  const [open, setOpen] = useState(false);
  const [isDateOpen, setIsDateOpen] = useState(false);
  const updateOuting = useUpdateOuting();
  const { data: locations } = useLocations();
  const [coverImageUrl, setCoverImageUrl] = useState<string | null>((outing as any).cover_image_url ?? null);
  const [isUploadingCover, setIsUploadingCover] = useState(false);
  const { isOrganizer, isAdmin } = useUserRole();
  const canEditLink = isOrganizer || isAdmin;
  const { data: paymentLink, isSuccess: paymentLinkLoaded } = useOutingPaymentLink(outing.id, open && !!outing.is_external);
  const { data: providerCost, isSuccess: providerCostLoaded } = useOutingProviderCost(outing.id, open && !!outing.is_external);
  const { data: providers } = useExternalProviders(open && !!outing.is_external);
  const [externalValues, setExternalValues] = useState<ExternalOutingValues>(EMPTY_EXTERNAL_VALUES);
  const [externalErrors, setExternalErrors] = useState<ExternalOutingErrors>({});
  const hasRegistrants = (outing.reservations ?? []).some((r) => r.status !== "annulé");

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

  const outingDate = new Date(outing.date_time);
  const endDate = outing.end_date ? new Date(outing.end_date) : null;

  const form = useForm<EditOutingFormData>({
    resolver: zodResolver(editOutingSchema),
    defaultValues: {
      title: outing.title,
      description: outing.description || "",
      date: outingDate,
      startTime: format(outingDate, "HH:mm"),
      endTime: endDate ? format(endDate, "HH:mm") : "",
      waterEntryTime: toHHMM(outing.water_entry_time),
      waterExitTime: toHHMM(outing.water_exit_time),
      location: outing.location,
      location_id: outing.location_id || "",
      outing_type: outing.outing_type,
      max_participants: outing.max_participants,
    },
  });

  useEffect(() => {
    if (open) {
      setCoverImageUrl((outing as any).cover_image_url ?? null);
      form.reset({
        title: outing.title,
        description: outing.description || "",
        date: outingDate,
        startTime: format(outingDate, "HH:mm"),
        endTime: endDate ? format(endDate, "HH:mm") : "",
        waterEntryTime: toHHMM(outing.water_entry_time),
        waterExitTime: toHHMM(outing.water_exit_time),
        location: outing.location,
        location_id: outing.location_id || "",
        outing_type: outing.outing_type,
        max_participants: outing.max_participants,
      });
    }
  }, [open, outing]);

  useEffect(() => {
    if (!open || !outing.is_external) return;
    setExternalErrors({});
    setExternalValues((current) => ({
      ...current,
      providerId: outing.provider_id ?? "",
      price: outing.price_per_person != null ? String(outing.price_per_person).replace(".", ",") : "",
      paymentDeadline: outing.payment_deadline ?? "",
      cancellationDeadline: outing.cancellation_deadline ?? "",
      conditions: outing.external_conditions ?? "",
    }));
  }, [open, outing]);

  useEffect(() => {
    if (open && paymentLinkLoaded) {
      setExternalValues((current) => ({ ...current, helloassoUrl: paymentLink ?? "" }));
    }
  }, [open, paymentLinkLoaded, paymentLink]);

  useEffect(() => {
    if (open && providerCostLoaded) {
      setExternalValues((current) => ({ ...current, rateId: providerCost?.rate_id ?? "" }));
    }
  }, [open, providerCostLoaded, providerCost]);

  const providerCapacity =
    (outing.is_external && providers?.find((p) => p.id === externalValues.providerId)?.max_participants) || null;

  useEffect(() => {
    if (open && providerCapacity && externalValues.providerId !== outing.provider_id && form.getValues("max_participants") > providerCapacity) {
      form.setValue("max_participants", providerCapacity);
    }
  }, [open, providerCapacity, externalValues.providerId, outing.provider_id, form]);

  /** undefined = tarif inchangé (le coût déjà enregistré n'est pas réécrit si le tarif a évolué depuis) */
  const getProviderCostUpdate = () => {
    if (!canEditLink || !providerCostLoaded) return undefined;
    const providerChanged = externalValues.providerId !== outing.provider_id;
    if (!providerChanged && externalValues.rateId === (providerCost?.rate_id ?? "")) return undefined;
    const rate = providers?.find((p) => p.id === externalValues.providerId)?.rates.find((r) => r.id === externalValues.rateId);
    return rate ? { rate_id: rate.id, departure: rate.label, boat_cost: rate.boat_cost } : null;
  };

  const selectedLocationId = form.watch("location_id");

  const handleLocationChange = (locationId: string) => {
    form.setValue("location_id", locationId);
    const selectedLocation = locations?.find((l) => l.id === locationId);
    if (selectedLocation) {
      form.setValue("location", selectedLocation.name);
    }
  };

  const onSubmit = (data: EditOutingFormData) => {
    if (outing.is_external) {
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

    let endDateTime: Date | undefined;
    if (data.endTime) {
      endDateTime = new Date(data.date);
      const [endHours, endMinutes] = data.endTime.split(":").map(Number);
      endDateTime.setHours(endHours, endMinutes);
    }

    updateOuting.mutate(
      {
        outingId: outing.id,
        title: data.title,
        description: data.description || null,
        date_time: startDateTime.toISOString(),
        end_date: endDateTime?.toISOString() || null,
        water_entry_time: toTimeValue(data.waterEntryTime),
        water_exit_time: toTimeValue(data.waterExitTime),
        location: data.location,
        location_id: data.location_id || null,
        outing_type: data.outing_type as OutingType,
        max_participants: data.max_participants,
        cover_image_url: coverImageUrl,
        ...(outing.is_external && {
          ...toExternalColumns(externalValues),
          // Lien laissé intact s'il n'a pas pu être lu ou si l'utilisateur ne peut pas le modifier
          helloasso_url: canEditLink && paymentLinkLoaded ? externalValues.helloassoUrl.trim() || null : undefined,
          provider_cost: getProviderCostUpdate(),
        }),
      },
      {
        onSuccess: () => {
          setOpen(false);
        },
      }
    );
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="gap-2">
          <Pencil className="h-4 w-4" />
          Modifier
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Modifier la sortie</DialogTitle>
          <DialogDescription>
            Modifiez les informations de la sortie
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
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

            {outing.is_external && (
              <div className="rounded-lg border-2 border-orange-500 p-4">
                <ExternalOutingFields
                  values={externalValues}
                  onChange={setExternalValues}
                  errors={externalErrors}
                  lockedProviderName={hasRegistrants ? outing.provider_name : null}
                  canEditLink={canEditLink}
                  canManageRates={canEditLink}
                  savedCost={externalValues.providerId === outing.provider_id ? providerCost : null}
                  maxParticipants={form.watch("max_participants")}
                  outingDate={form.watch("date")}
                />
              </div>
            )}

            {/* Image de couverture (optionnelle) */}
            <FormItem>
              <FormLabel>Image de la sortie (optionnel)</FormLabel>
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

            <div className="grid gap-4 sm:grid-cols-3">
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
                          disabled={(date) => date > new Date("2030-12-31")}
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
                    <FormLabel>Début</FormLabel>
                    <FormControl>
                      <Input type="time" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="endTime"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Fin</FormLabel>
                    <FormControl>
                      <Input type="time" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                control={form.control}
                name="waterEntryTime"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Heure mise à l'eau</FormLabel>
                    <FormControl>
                      <Input type="time" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="waterExitTime"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Heure sortie eau</FormLabel>
                    <FormControl>
                      <Input
                        type="time"
                        {...field}
                        onChange={(e) => {
                          const value = e.target.value;
                          field.onChange(value);
                          // Recalcule la fin du RDV (sortie de l'eau + 30 min pour rangement & départ)
                          if (value) {
                            form.setValue("endTime", addMinutes(value, 30), {
                              shouldValidate: true,
                              shouldDirty: true,
                            });
                          }
                        }}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                control={form.control}
                name="location_id"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Lieu enregistré</FormLabel>
                    <Select onValueChange={handleLocationChange} value={field.value || ""}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder="Sélectionner un lieu" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {locations?.map((location) => (
                          <SelectItem key={location.id} value={location.id}>
                            {location.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="location"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Ou saisir un lieu</FormLabel>
                    <FormControl>
                      <Input
                        placeholder="Marseille, Calanque de Sormiou"
                        {...field}
                        disabled={!!selectedLocationId}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                control={form.control}
                name="outing_type"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Type de sortie</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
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
                          max={providerCapacity ?? 100}
                          className="w-20 text-center"
                          {...field}
                          onChange={(e) => field.onChange(Math.min(providerCapacity ?? 100, parseInt(e.target.value) || 1))}
                        />
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          onClick={() => field.onChange(Math.min(providerCapacity ?? 100, field.value + 1))}
                        >
                          +
                        </Button>
                      </div>
                    </FormControl>
                    {providerCapacity && (
                      <p className="text-xs text-muted-foreground">
                        {providerCapacity} participants maximum, prestataire non compris
                      </p>
                    )}
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <Button
              type="submit"
              variant="ocean"
              className="w-full"
              disabled={updateOuting.isPending}
            >
              {updateOuting.isPending ? "Enregistrement..." : "Enregistrer les modifications"}
            </Button>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
};

export default EditOutingDialog;
