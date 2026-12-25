import { useEffect, useState, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Loader2, User, Save, Camera, MapPin, Phone, Calendar, AlertCircle, UserCircle, Shield, FolderOpen, ExternalLink, QrCode, FileText, Upload, AlertTriangle, CheckCircle2, GraduationCap, Shirt } from "lucide-react";
import Layout from "@/components/layout/Layout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage, FormDescription } from "@/components/ui/form";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { useAuth } from "@/contexts/AuthContext";
import { useViewMode } from "@/contexts/ViewModeContext";
import { useProfileDirectory } from "@/hooks/useProfileDirectory";
import { useOwnLicense } from "@/hooks/useOwnLicense";
import { useOwnApneaLevel } from "@/hooks/useOwnApneaLevel";
import { useApneaLevels } from "@/hooks/useApneaLevels";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getCurrentSeasonYear, getSeasonLabel } from "@/hooks/useMembershipYearlyStatus";
import { parseLicensePdf } from "@/lib/parseLicensePdf";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { formatFirstName, formatLastName } from "@/lib/formatName";
import FishLevelCard from "@/components/profile/FishLevelCard";
import { format, differenceInCalendarDays } from "date-fns";
import { fr } from "date-fns/locale";
import { QRCodeSVG } from "qrcode.react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

// French phone regex: accepts formats like 06 12 34 56 78, 0612345678, +33612345678
const frenchPhoneRegex = /^(?:(?:\+|00)33[\s.-]?|0)[1-9](?:[\s.-]?\d{2}){4}$/;

const profileSchema = z.object({
  first_name: z.string().min(2, "Le prénom doit faire au moins 2 caractères").max(50),
  last_name: z.string().min(2, "Le nom doit faire au moins 2 caractères").max(50),
  phone: z.string()
    .optional()
    .refine(
      (val) => !val || frenchPhoneRegex.test(val.replace(/\s/g, "")),
      { message: "Format invalide. Ex: 06 12 34 56 78 ou +33612345678" }
    ),
  birth_date: z.string().optional(),
  address: z.string().optional(),
  emergency_contact_name: z.string().optional(),
  emergency_contact_phone: z.string()
    .optional()
    .refine(
      (val) => !val || frenchPhoneRegex.test(val.replace(/\s/g, "")),
      { message: "Format invalide. Ex: 06 12 34 56 78" }
    ),
  security_docs_url: z.string().url("URL invalide").optional().or(z.literal("")),
  tshirt_size: z.string().optional(),
  lycra_size: z.string().optional(),
  fin_size: z.string().optional(),
});

const CLOTHING_SIZES = ["XS", "S", "M", "L", "XL", "XXL", "3XL"];
const LYCRA_SIZES_FEMME = ["XS", "S", "M", "L", "XL", "XXL"];
const LYCRA_SIZES_HOMME = ["S", "M", "L", "XL", "XXL"];
const lycraSizesFor = (gender?: string | null) =>
  gender === "Homme" ? LYCRA_SIZES_HOMME : LYCRA_SIZES_FEMME;
const FIN_SIZES = ["34-35", "36-37", "38-39", "40-41", "42-43", "44-45", "46-47"];

const SIZE_FIELDS = [
  { name: "tshirt_size", label: "T-shirt", placeholder: "Taille", options: CLOTHING_SIZES },
  { name: "lycra_size", label: "Lycra", placeholder: "Taille", options: LYCRA_SIZES_FEMME },
  { name: "fin_size", label: "Palmes (pointure)", placeholder: "Pointure", options: FIN_SIZES },
] as const;

type ProfileData = z.infer<typeof profileSchema>;

const Profile = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user, loading: authLoading } = useAuth();
  const { isMemberPreview } = useViewMode();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [showQrDialog, setShowQrDialog] = useState(false);

  // Fetch app profile
  const { data: profile, isLoading: profileLoading } = useQuery({
    queryKey: ["profile", user?.id],
    queryFn: async () => {
      if (!user) return null;
      const { data, error } = await supabase
        .from("profiles")
        .select("*")
        .eq("id", user.id)
        .maybeSingle();

      if (error) throw error;
      return data;
    },
    enabled: !!user,
  });

  // Fetch directory profile (club_members_directory)
  const { directoryProfile, isLoading: directoryLoading, updateDirectoryProfile } = useProfileDirectory(user?.email);

  // Licence de la saison en cours
  const currentSeason = getCurrentSeasonYear();
  const { license, saveLicense } = useOwnLicense(currentSeason, directoryProfile?.id);
  const licenseFileInputRef = useRef<HTMLInputElement>(null);
  const [licenseDraft, setLicenseDraft] = useState<{ file: File; licenseNumber: string; expiryDate: string } | null>(null);
  const [parsingLicense, setParsingLicense] = useState(false);

  const handleLicenseFileSelect = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    if (file.type !== "application/pdf") {
      toast.error("Veuillez sélectionner un fichier PDF");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error("Le fichier doit faire moins de 5MB");
      return;
    }

    setParsingLicense(true);
    try {
      const parsed = await parseLicensePdf(file);
      setLicenseDraft({
        file,
        licenseNumber: parsed.licenseNumber ?? "",
        expiryDate: parsed.expiryDate ?? "",
      });
      if (!parsed.licenseNumber || !parsed.expiryDate) {
        toast.info("Numéro et/ou date non détectés automatiquement — vérifiez avant d'enregistrer");
      }
    } finally {
      setParsingLicense(false);
    }
  };

  // Niveau d'apnée de la saison (carte de niveau)
  const { levelStatus, saveLevel } = useOwnApneaLevel(currentSeason, directoryProfile?.id, user?.email);
  const { data: apneaLevels } = useApneaLevels();
  const levelCardInputRef = useRef<HTMLInputElement>(null);
  const [levelDraft, setLevelDraft] = useState<{ file: File; level: string } | null>(null);

  const handleLevelCardSelect = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.type !== "application/pdf" && !file.type.startsWith("image/")) {
      toast.error("Veuillez sélectionner une image ou un PDF");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error("Le fichier doit faire moins de 5MB");
      return;
    }
    setLevelDraft({ file, level: directoryProfile?.apnea_level ?? "" });
  };

  const handleLevelConfirm = () => {
    if (!levelDraft?.level) {
      toast.error("Sélectionnez votre niveau");
      return;
    }
    saveLevel.mutate(levelDraft, { onSuccess: () => setLevelDraft(null) });
  };

  const handleViewLevelCard = async () => {
    if (!levelStatus?.level_card_path) return;
    const { data, error } = await supabase.storage
      .from("licenses")
      .createSignedUrl(levelStatus.level_card_path, 60);
    if (error || !data) {
      toast.error("Impossible d'ouvrir le document");
      return;
    }
    window.open(data.signedUrl, "_blank", "noopener,noreferrer");
  };

  const apneaLevelsByFederation = (apneaLevels ?? []).reduce((acc, level) => {
    const key = level.federation || "Autres";
    (acc[key] ??= []).push(level);
    return acc;
  }, {} as Record<string, NonNullable<typeof apneaLevels>>);

  const handleLicenseConfirm = () => {
    if (!licenseDraft || !licenseDraft.licenseNumber || !licenseDraft.expiryDate) {
      toast.error("Numéro de licence et date de validité requis");
      return;
    }
    saveLicense.mutate(licenseDraft, {
      onSuccess: () => setLicenseDraft(null),
    });
  };

  const handleViewLicenseDocument = async () => {
    if (!license?.license_document_path) return;
    const { data, error } = await supabase.storage
      .from("licenses")
      .createSignedUrl(license.license_document_path, 60);
    if (error || !data) {
      toast.error("Impossible d'ouvrir le document");
      return;
    }
    window.open(data.signedUrl, "_blank", "noopener,noreferrer");
  };

  const licenseExpiryStatus = (() => {
    if (!license?.license_expiry_date) return null;
    const days = differenceInCalendarDays(new Date(license.license_expiry_date), new Date());
    if (days < 0) return { variant: "expired" as const, label: "Licence expirée" };
    if (days <= 30) return { variant: "soon" as const, label: `Expire dans ${days} jour${days > 1 ? "s" : ""}` };
    return { variant: "valid" as const, label: "Licence valide" };
  })();

  // Fetch current year outing count for fish level
  const { data: outingsCounts, isFetched: outingsFetched } = useQuery({
    queryKey: ["profile-outings-count", user?.id],
    queryFn: async () => {
      if (!user) return { total: 0, external: 0 };
      const year = new Date().getFullYear();
      const startOfYear = `${year}-01-01T00:00:00`;
      const endOfYear = `${year}-12-31T23:59:59`;
      const nowIso = new Date().toISOString();

      // Regular reservations
      const { data: presences } = await supabase
        .from("reservations")
        .select("outing:outings!inner(date_time, is_external)")
        .eq("user_id", user.id)
        .eq("status", "confirmé")
        .eq("is_present", true)
        .gte("outing.date_time", startOfYear)
        .lte("outing.date_time", endOfYear)
        .lt("outing.date_time", nowIso);

      // Historical participants matched by email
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
    },
    enabled: !!user,
  });
  const outingsCount = outingsCounts?.total ?? 0;

  const form = useForm<ProfileData>({
    resolver: zodResolver(profileSchema),
    defaultValues: {
      first_name: "",
      last_name: "",
      phone: "",
      birth_date: "",
      address: "",
      emergency_contact_name: "",
      emergency_contact_phone: "",
      security_docs_url: "",
      tshirt_size: "",
      lycra_size: "",
      fin_size: "",
    },
  });

  useEffect(() => {
    if (profile || directoryProfile) {
      form.reset({
        first_name: profile?.first_name ?? directoryProfile?.first_name ?? "",
        last_name: profile?.last_name ?? directoryProfile?.last_name ?? "",
        phone: directoryProfile?.phone ?? profile?.phone ?? "",
        birth_date: directoryProfile?.birth_date ?? "",
        address: directoryProfile?.address ?? "",
        emergency_contact_name: directoryProfile?.emergency_contact_name ?? "",
        emergency_contact_phone: directoryProfile?.emergency_contact_phone ?? "",
        security_docs_url: directoryProfile?.security_docs_url ?? "",
        tshirt_size: directoryProfile?.tshirt_size ?? "",
        lycra_size: directoryProfile?.lycra_size ?? "",
        fin_size: directoryProfile?.fin_size ?? "",
      });
    }
  }, [profile, directoryProfile, form]);

  const updateProfile = useMutation({
    mutationFn: async (data: ProfileData) => {
      if (!user) throw new Error("Non connecté");

      // Normalize phone number (remove spaces for storage)
      const normalizedPhone = data.phone?.replace(/\s/g, "") || null;

      // Update app profile (names + phone for carpool)
      const { error: profileError } = await supabase
        .from("profiles")
        .update({
          first_name: formatFirstName(data.first_name),
          last_name: formatLastName(data.last_name),
          phone: normalizedPhone,
        })
        .eq("id", user.id);

      if (profileError) throw profileError;

      // Update directory profile if exists
      if (directoryProfile) {
        await updateDirectoryProfile.mutateAsync({
          first_name: formatFirstName(data.first_name),
          last_name: formatLastName(data.last_name),
          phone: data.phone || null,
          birth_date: data.birth_date || null,
          address: data.address || null,
          emergency_contact_name: data.emergency_contact_name || null,
          emergency_contact_phone: data.emergency_contact_phone || null,
          security_docs_url: data.security_docs_url || null,
          tshirt_size: data.tshirt_size || null,
          lycra_size: data.lycra_size || null,
          fin_size: data.fin_size || null,
        });
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["profile"] });
      toast.success("Profil mis à jour !");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Erreur lors de la mise à jour");
    },
  });

  const handleAvatarUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file || !user) return;

    if (!file.type.startsWith("image/")) {
      toast.error("Veuillez sélectionner une image");
      return;
    }

    if (file.size > 2 * 1024 * 1024) {
      toast.error("L'image doit faire moins de 2MB");
      return;
    }

    setUploading(true);
    try {
      const fileExt = file.name.split(".").pop();
      const filePath = `${user.id}/avatar.${fileExt}`;

      const { error: uploadError } = await supabase.storage
        .from("avatars")
        .upload(filePath, file, { upsert: true });

      if (uploadError) throw uploadError;

      const { data: urlData } = supabase.storage
        .from("avatars")
        .getPublicUrl(filePath);

      const avatarUrl = `${urlData.publicUrl}?t=${Date.now()}`;

      const { error: updateError } = await supabase
        .from("profiles")
        .update({ avatar_url: avatarUrl })
        .eq("id", user.id);

      if (updateError) throw updateError;

      queryClient.invalidateQueries({ queryKey: ["profile"] });
      toast.success("Photo de profil mise à jour !");
    } catch (error: any) {
      toast.error(error.message || "Erreur lors de l'upload");
    } finally {
      setUploading(false);
    }
  };

  useEffect(() => {
    if (!authLoading && !user) {
      navigate("/auth");
    }
  }, [user, authLoading, navigate]);

  if (authLoading || profileLoading || directoryLoading) {
    return (
      <Layout>
        <div className="flex min-h-[50vh] items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      </Layout>
    );
  }

  const initials = profile
    ? `${profile.first_name?.[0] ?? ""}${profile.last_name?.[0] ?? ""}`
    : "?";

  const formatBirthDate = (date: string | null) => {
    if (!date) return "-";
    try {
      return format(new Date(date), "d MMMM yyyy", { locale: fr });
    } catch {
      return date;
    }
  };

  return (
    <>
    <Layout>
      <section className="py-12">
        <div className="container mx-auto max-w-2xl px-4">
          <Card className="shadow-card">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <User className="h-5 w-5 text-primary" />
                Mon Profil
              </CardTitle>
            </CardHeader>
            <CardContent>
              {/* Avatar Section */}
              <div className="mb-6 flex flex-col items-center gap-4">
                <div className="flex items-center gap-4">
                  <div className="relative">
                    <Avatar className="h-24 w-24">
                      <AvatarImage src={profile?.avatar_url ?? undefined} />
                      <AvatarFallback className="bg-primary text-primary-foreground text-2xl">
                        {initials}
                      </AvatarFallback>
                    </Avatar>
                    <Button
                      size="icon"
                      variant="secondary"
                      className="absolute -bottom-2 -right-2 h-8 w-8 rounded-full"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={uploading}
                    >
                      {uploading ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Camera className="h-4 w-4" />
                      )}
                    </Button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={handleAvatarUpload}
                    />
                  </div>

                  {/* QR Code bouton — encadrants avec dossier secu */}
                  {!isMemberPreview && directoryProfile?.is_encadrant && directoryProfile?.security_docs_url && (
                    <Button
                      type="button"
                      variant="outline"
                      className="flex flex-col items-center gap-1 h-auto py-3 px-4 ml-4 border-red-500 text-red-600 hover:bg-red-500 hover:text-white"
                      onClick={() => setShowQrDialog(true)}
                    >
                      <QrCode className="h-8 w-8" />
                      <span className="text-xs font-medium">Docs sécu</span>
                    </Button>
                  )}
                </div>

                {/* Member Code & Encadrant Badge */}
                <div className="flex items-center gap-2">
                  {directoryProfile?.member_id && (
                    <Badge variant="outline" className="font-mono">
                      {directoryProfile.member_id}
                    </Badge>
                  )}
                  {profile?.member_code && !directoryProfile?.member_id && (
                    <Badge variant="outline" className="font-mono">
                      {profile.member_code}
                    </Badge>
                  )}
                  {!isMemberPreview && directoryProfile?.is_encadrant && (
                    <Badge className="bg-primary text-primary-foreground flex items-center gap-1">
                      <Shield className="h-3 w-3" />
                      Encadrant
                    </Badge>
                  )}
                </div>
              </div>

              {/* Fish level card */}
              <FishLevelCard outingsCount={outingsCount} externalCount={outingsCounts?.external ?? 0} userId={user?.id} ready={outingsFetched} />

              {/* Read-only info from directory */}
              {directoryProfile && (
                <div className="mb-6 rounded-lg border border-border bg-muted/30 p-4 space-y-3">
                  <h4 className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                    <UserCircle className="h-4 w-4" />
                    Informations du fichier adhérent
                  </h4>
                  <div className="grid gap-3 sm:grid-cols-2 text-sm">
                    <div className="flex items-center gap-2">
                      <Calendar className="h-4 w-4 text-muted-foreground" />
                      <span className="text-muted-foreground">Arrivée:</span>
                      <span>{directoryProfile.joined_at || "-"}</span>
                    </div>
                    {directoryProfile.gender && (
                      <div className="flex items-center gap-2">
                        <User className="h-4 w-4 text-muted-foreground" />
                        <span className="text-muted-foreground">Genre:</span>
                        <span>{directoryProfile.gender}</span>
                      </div>
                    )}
                    {directoryProfile.apnea_level && (
                      <div className="flex items-center gap-2">
                        <Badge variant="outline" className="text-xs">
                          Niveau: {directoryProfile.apnea_level}
                        </Badge>
                      </div>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground mt-2">
                    Ces informations sont gérées par l'administration du club.
                  </p>
                </div>
              )}

              {/* Niveau d'apnée : carte de niveau */}
              {directoryProfile && (
                <div className="mb-6 rounded-lg border border-border p-4 space-y-3">
                  <h4 className="text-sm font-medium flex items-center gap-2">
                    <GraduationCap className="h-4 w-4 text-primary" />
                    Mon niveau d'apnée {getSeasonLabel(currentSeason)}
                  </h4>

                  {levelDraft ? (
                    <div className="space-y-3">
                      <p className="text-xs text-muted-foreground">
                        Carte « {levelDraft.file.name} » — choisissez le niveau indiqué sur la carte.
                      </p>
                      <Select value={levelDraft.level} onValueChange={(v) => setLevelDraft({ ...levelDraft, level: v })}>
                        <SelectTrigger>
                          <SelectValue placeholder="Sélectionner mon niveau" />
                        </SelectTrigger>
                        <SelectContent>
                          {Object.entries(apneaLevelsByFederation).map(([federation, levels]) => (
                            <SelectGroup key={federation}>
                              <SelectLabel>{federation}</SelectLabel>
                              {levels.map((level) => (
                                <SelectItem key={level.id} value={level.code}>{level.code}</SelectItem>
                              ))}
                            </SelectGroup>
                          ))}
                        </SelectContent>
                      </Select>
                      <div className="flex gap-2">
                        <Button type="button" variant="ocean" size="sm" onClick={handleLevelConfirm} disabled={saveLevel.isPending}>
                          {saveLevel.isPending ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Save className="h-4 w-4 mr-1" />}
                          Enregistrer
                        </Button>
                        <Button type="button" variant="ghost" size="sm" onClick={() => setLevelDraft(null)}>
                          Annuler
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <p className="text-sm text-muted-foreground">
                        {directoryProfile.apnea_level
                          ? <>Niveau actuel : <strong>{directoryProfile.apnea_level}</strong></>
                          : "Aucun niveau renseigné pour cette saison."}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {levelStatus?.level_card_path && (
                          <Button type="button" variant="outline" size="sm" onClick={handleViewLevelCard}>
                            <FileText className="h-4 w-4 mr-1" />
                            Voir ma carte
                          </Button>
                        )}
                        <Button type="button" variant="outline" size="sm" onClick={() => levelCardInputRef.current?.click()}>
                          <Upload className="h-4 w-4 mr-1" />
                          {levelStatus?.level_card_path ? "Remplacer ma carte" : "Mettre à jour avec ma carte de niveau"}
                        </Button>
                      </div>
                    </div>
                  )}
                  <input
                    ref={levelCardInputRef}
                    type="file"
                    accept="image/*,application/pdf"
                    className="hidden"
                    onChange={handleLevelCardSelect}
                  />
                </div>
              )}

              {/* Licence saisonnière */}
              {directoryProfile && (
                <div className="mb-6 rounded-lg border border-border p-4 space-y-3">
                  <h4 className="text-sm font-medium flex items-center gap-2">
                    <FileText className="h-4 w-4 text-primary" />
                    Ma licence {getSeasonLabel(currentSeason)}
                  </h4>

                  {license?.license_document_path && !licenseDraft ? (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        {licenseExpiryStatus?.variant === "expired" && (
                          <Badge variant="outline" className="border-destructive bg-destructive/10 text-destructive">
                            <AlertTriangle className="h-3 w-3 mr-1" />
                            {licenseExpiryStatus.label}
                          </Badge>
                        )}
                        {licenseExpiryStatus?.variant === "soon" && (
                          <Badge variant="outline" className="border-orange-400 bg-orange-50 text-orange-700">
                            <AlertTriangle className="h-3 w-3 mr-1" />
                            {licenseExpiryStatus.label}
                          </Badge>
                        )}
                        {licenseExpiryStatus?.variant === "valid" && (
                          <Badge variant="outline" className="border-green-500 bg-green-50 text-green-700">
                            <CheckCircle2 className="h-3 w-3 mr-1" />
                            {licenseExpiryStatus.label}
                          </Badge>
                        )}
                      </div>
                      <p className="text-sm text-muted-foreground">
                        N° {license.license_number || "-"} · Valide jusqu'au{" "}
                        {license.license_expiry_date ? formatBirthDate(license.license_expiry_date) : "-"}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <Button type="button" variant="outline" size="sm" onClick={handleViewLicenseDocument}>
                          <FileText className="h-4 w-4 mr-1" />
                          Voir le document
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => licenseFileInputRef.current?.click()}
                          disabled={parsingLicense}
                        >
                          <Upload className="h-4 w-4 mr-1" />
                          Remplacer
                        </Button>
                      </div>
                    </div>
                  ) : licenseDraft ? (
                    <div className="space-y-3">
                      <p className="text-xs text-muted-foreground">
                        Vérifiez les informations détectées sur « {licenseDraft.file.name} » avant d'enregistrer.
                      </p>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <label className="text-sm font-medium">Numéro de licence</label>
                          <Input
                            value={licenseDraft.licenseNumber}
                            onChange={(e) => setLicenseDraft({ ...licenseDraft, licenseNumber: e.target.value })}
                            placeholder="0433834"
                          />
                        </div>
                        <div>
                          <label className="text-sm font-medium">Date de validité</label>
                          <Input
                            type="date"
                            value={licenseDraft.expiryDate}
                            onChange={(e) => setLicenseDraft({ ...licenseDraft, expiryDate: e.target.value })}
                          />
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <Button
                          type="button"
                          variant="ocean"
                          size="sm"
                          onClick={handleLicenseConfirm}
                          disabled={saveLicense.isPending}
                        >
                          {saveLicense.isPending ? (
                            <Loader2 className="h-4 w-4 mr-1 animate-spin" />
                          ) : (
                            <Save className="h-4 w-4 mr-1" />
                          )}
                          Enregistrer
                        </Button>
                        <Button type="button" variant="ghost" size="sm" onClick={() => setLicenseDraft(null)}>
                          Annuler
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => licenseFileInputRef.current?.click()}
                      disabled={parsingLicense}
                    >
                      {parsingLicense ? (
                        <Loader2 className="h-4 w-4 mr-1 animate-spin" />
                      ) : (
                        <Upload className="h-4 w-4 mr-1" />
                      )}
                      Importer ma licence (PDF)
                    </Button>
                  )}

                  <input
                    ref={licenseFileInputRef}
                    type="file"
                    accept="application/pdf"
                    className="hidden"
                    onChange={handleLicenseFileSelect}
                  />
                </div>
              )}

              <Form {...form}>
                <form
                  onSubmit={form.handleSubmit((data) => updateProfile.mutate(data))}
                  className="space-y-4"
                >
                  <div className="grid gap-4 sm:grid-cols-2">
                    <FormField
                      control={form.control}
                      name="first_name"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Prénom</FormLabel>
                          <FormControl>
                            <Input {...field} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={form.control}
                      name="last_name"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Nom</FormLabel>
                          <FormControl>
                            <Input {...field} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>

                  {/* Phone - always visible (for carpool feature) */}
                  <Separator />
                  <h4 className="text-sm font-medium">Mes coordonnées</h4>
                  
                  <FormField
                    control={form.control}
                    name="phone"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className="flex items-center gap-2">
                          <Phone className="h-4 w-4" />
                          Téléphone
                        </FormLabel>
                        <FormControl>
                          <Input 
                            {...field} 
                            type="tel"
                            placeholder="06 12 34 56 78" 
                            inputMode="tel"
                          />
                        </FormControl>
                        <FormDescription>
                          Utilisé pour le covoiturage et les urgences
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  {directoryProfile && (
                    <>
                      <FormField
                        control={form.control}
                        name="birth_date"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel className="flex items-center gap-2">
                              <Calendar className="h-4 w-4" />
                              Date de naissance
                            </FormLabel>
                            <FormControl>
                              <Input {...field} type="date" />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      <FormField
                        control={form.control}
                        name="address"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel className="flex items-center gap-2">
                              <MapPin className="h-4 w-4" />
                              Adresse
                            </FormLabel>
                            <FormControl>
                              <Input {...field} placeholder="Adresse complète" />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      <div className="rounded-lg border p-4 space-y-4">
                        <div>
                          <h4 className="text-sm font-medium flex items-center gap-2">
                            <Shirt className="h-4 w-4" />
                            Mes tailles
                          </h4>
                          <p className="text-sm text-muted-foreground">
                            Utilisées pour les commandes groupées du club.
                          </p>
                        </div>
                        <div className="grid gap-4 sm:grid-cols-3">
                          {SIZE_FIELDS.map(({ name, label, placeholder, options }) => (
                            <FormField
                              key={name}
                              control={form.control}
                              name={name}
                              render={({ field }) => (
                                <FormItem>
                                  <FormLabel>{label}</FormLabel>
                                  <Select
                                    value={field.value || undefined}
                                    onValueChange={field.onChange}
                                  >
                                    <FormControl>
                                      <SelectTrigger>
                                        <SelectValue placeholder={placeholder} />
                                      </SelectTrigger>
                                    </FormControl>
                                    <SelectContent>
                                      {(name === "lycra_size"
                                        ? (() => {
                                            const base = lycraSizesFor(directoryProfile?.gender);
                                            return field.value && !base.includes(field.value)
                                              ? [...base, field.value]
                                              : base;
                                          })()
                                        : options
                                      ).map((size) => (
                                        <SelectItem key={size} value={size}>
                                          {size}
                                        </SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                  <FormMessage />
                                </FormItem>
                              )}
                            />
                          ))}
                        </div>
                      </div>

                      <Separator />
                      <h4 className="text-sm font-medium flex items-center gap-2">
                        <AlertCircle className="h-4 w-4 text-destructive" />
                        Contact d'urgence
                      </h4>

                      <div className="grid gap-4 sm:grid-cols-2">
                        <FormField
                          control={form.control}
                          name="emergency_contact_name"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>Nom du contact</FormLabel>
                              <FormControl>
                                <Input {...field} placeholder="Nom" />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />

                        <FormField
                          control={form.control}
                          name="emergency_contact_phone"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>Téléphone</FormLabel>
                              <FormControl>
                                <Input 
                                  {...field} 
                                  type="tel"
                                  placeholder="06 12 34 56 78" 
                                  inputMode="tel"
                                />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      </div>
                    </>
                  )}

                  {/* Dossier sécurité - encadrants uniquement */}
                  {!isMemberPreview && directoryProfile?.is_encadrant && (
                    <>
                      <Separator />
                      <h4 className="text-sm font-medium flex items-center gap-2">
                        <FolderOpen className="h-4 w-4 text-primary" />
                        Documents de sécurité
                      </h4>

                      <FormField
                        control={form.control}
                        name="security_docs_url"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel className="flex items-center gap-2">
                              Lien dossier Drive
                            </FormLabel>
                            <div className="flex gap-2">
                              <FormControl>
                                <Input
                                  {...field}
                                  type="url"
                                  placeholder="https://drive.google.com/..."
                                />
                              </FormControl>
                              {field.value && (
                                <a
                                  href={field.value}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="flex-shrink-0"
                                >
                                  <Button type="button" variant="outline" size="icon">
                                    <ExternalLink className="h-4 w-4" />
                                  </Button>
                                </a>
                              )}
                            </div>
                            <FormDescription>
                              Dossier partagé avec vos documents de sécu (BNSSA, secourisme, assurance…)
                            </FormDescription>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </>
                  )}

                  <div className="rounded-lg border border-border bg-muted/30 p-4">
                    <p className="text-sm text-muted-foreground">
                      <strong>Email :</strong> {user?.email}
                    </p>
                    {!directoryProfile && (
                      <p className="mt-2 text-xs text-muted-foreground">
                        Votre email ne figure pas encore dans le fichier adhérents. Contactez l'administration pour y être ajouté.
                      </p>
                    )}
                  </div>

                  <Button
                    type="submit"
                    variant="ocean"
                    className="w-full"
                    disabled={updateProfile.isPending}
                  >
                    {updateProfile.isPending ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <Save className="mr-2 h-4 w-4" />
                    )}
                    Enregistrer
                  </Button>
                </form>
              </Form>
            </CardContent>
          </Card>
        </div>
      </section>
    </Layout>

      {/* QR Code Dialog */}
      <Dialog open={showQrDialog} onOpenChange={setShowQrDialog}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Shield className="h-5 w-5 text-primary" />
              Documents de sécurité
            </DialogTitle>
          </DialogHeader>
          <div className="flex flex-col items-center gap-4 py-4">
            <p className="text-sm text-center text-muted-foreground">
              Présentez ce QR code lors d'un contrôle pour accéder au dossier de sécurité.
            </p>
            {directoryProfile?.security_docs_url && (
              <div className="rounded-lg border-4 border-primary p-3 bg-white">
                <QRCodeSVG
                  value={directoryProfile.security_docs_url}
                  size={220}
                  level="M"
                />
              </div>
            )}
            <p className="text-xs text-center text-muted-foreground break-all max-w-xs">
              {directoryProfile?.security_docs_url}
            </p>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
};

export default Profile;
