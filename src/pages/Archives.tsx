import { useState } from "react";
import { formatFullName } from "@/lib/formatName";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { Calendar, MapPin, Loader2, Image, Users, Search, FileText, Download, Upload, Edit, Save, X, Pencil, Trash2 } from "lucide-react";
import Layout from "@/components/layout/Layout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import imageCompression from "browser-image-compression";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useUserRole } from "@/hooks/useUserRole";
import { toast } from "sonner";
import OutingOriginFilter from "@/components/outings/OutingOriginFilter";
import { matchesOrigin, type OutingOrigin } from "@/lib/externalOuting";
import ExternalOutingBadge from "@/components/outings/external/ExternalOutingBadge";
import EditHistoricalOutingDialog from "@/components/outings/EditHistoricalOutingDialog";

const Archives = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user, loading: authLoading } = useAuth();
  const { isOrganizer, isAdmin, loading: roleLoading } = useUserRole();
  const [search, setSearch] = useState("");
  const [selectedYear, setSelectedYear] = useState<string>("all");
  const [uploadingOutingId, setUploadingOutingId] = useState<string | null>(null);
  const [editingReportId, setEditingReportId] = useState<string | null>(null);
  const [reportDraft, setReportDraft] = useState<string>("");
  const [editingHistoricalOuting, setEditingHistoricalOuting] = useState<any | null>(null);
  const [selectedEncadrant, setSelectedEncadrant] = useState<string>("all");
  const [originFilter, setOriginFilter] = useState<OutingOrigin>("all");
  const [zoomedPhoto, setZoomedPhoto] = useState<string | null>(null);
  const [openDialog, setOpenDialog] = useState<{ id: string; tab: string } | null>(null);

  const currentYear = new Date().getFullYear();
  const years = Array.from({ length: 5 }, (_, i) => currentYear - i);

  const { data: pastOutings, isLoading, refetch } = useQuery({
    queryKey: ["past-outings-archives", selectedYear],
    queryFn: async () => {
      let query = supabase
        .from("outings")
        .select(`
          id,
          title,
          outing_type,
          date_time,
          location,
          photos,
          session_report,
          is_deleted,
          is_archived,
          organizer_member_id,
          is_external,
          provider_name,
          organizer:profiles!outings_organizer_id_fkey(id, first_name, last_name, email),
          co_instructors:outing_co_instructors(user_id, profile:profiles(first_name, last_name)),
          location_details:locations(name),
          reservations(
            id,
            is_present,
            status,
            profile:profiles(id, first_name, last_name, email, avatar_url, apnea_level)
          )
        `)
        .eq("is_deleted", false)
        .eq("is_archived", true)
        .order("date_time", { ascending: false });

      if (selectedYear !== "all") {
        const yearStart = new Date(parseInt(selectedYear), 0, 1).toISOString();
        const yearEnd = new Date(parseInt(selectedYear), 11, 31, 23, 59, 59).toISOString();
        query = query.gte("date_time", yearStart).lte("date_time", yearEnd);
      }

      const { data, error } = await query;

      if (error) throw error;

      // Get historical participants for all outings
      const outingIds = data?.map(o => o.id) ?? [];
      const { data: historicalParticipants } = await supabase
        .from("historical_outing_participants")
        .select(`
          outing_id,
          member:club_members_directory(id, first_name, last_name, email)
        `)
        .in("outing_id", outingIds);

      // Get organizer member details for historical outings that have organizer_member_id
      const outingsWithMemberOrganizer = data?.filter(o => o.organizer_member_id) ?? [];
      const organizerMemberIds = outingsWithMemberOrganizer.map(o => o.organizer_member_id);
      
      let organizerMemberMap = new Map<string, { id: string; first_name: string; last_name: string }>();
      if (organizerMemberIds.length > 0) {
        const { data: organizerMembers } = await supabase
          .from("club_members_directory")
          .select("id, first_name, last_name")
          .in("id", organizerMemberIds);

        organizerMembers?.forEach(m => {
          organizerMemberMap.set(m.id, m);
        });
      }

      // Build email → club_members_directory name map for regular outings' organizers
      // This ensures a consistent canonical name across regular and historical outings
      const regularOrganizerEmails = (data ?? [])
        .filter(o => !o.organizer_member_id && (o.organizer as any)?.email)
        .map(o => (o.organizer as any).email.toLowerCase());
      let emailToCanonicalName = new Map<string, { first_name: string; last_name: string }>();
      if (regularOrganizerEmails.length > 0) {
        const { data: emailMembers } = await supabase
          .from("club_members_directory")
          .select("first_name, last_name, email")
          .in("email", regularOrganizerEmails);
        emailMembers?.forEach((m: any) => {
          emailToCanonicalName.set(m.email.toLowerCase(), { first_name: m.first_name, last_name: m.last_name });
        });
      }

      // Group historical participants by outing_id
      const historicalByOuting = new Map<string, any[]>();
      historicalParticipants?.forEach(hp => {
        const existing = historicalByOuting.get(hp.outing_id) ?? [];
        existing.push(hp.member);
        historicalByOuting.set(hp.outing_id, existing);
      });

      // Process outings: all archived outings are shown
      return data?.map(outing => {
        const confirmedParticipants = outing.reservations?.filter(
          (r: any) => r.status === "confirmé"
        ) ?? [];
        const presentParticipants = outing.reservations?.filter(
          (r: any) => r.status === "confirmé" && r.is_present
        ) ?? [];
        const historicalMembers = historicalByOuting.get(outing.id) ?? [];
        
        // Historical outings have historical_outing_participants
        const isHistorical = historicalMembers.length > 0;
        
        // Get the organizer from organizer_member_id for historical outings
        const organizerFromMemberDirectory = outing.organizer_member_id 
          ? organizerMemberMap.get(outing.organizer_member_id) 
          : null;
        
        // For historical outings: prefer organizer_member_id, fallback to profiles organizer
        // For regular outings: use club_members_directory canonical name if email matches, else profiles
        const displayedOrganizer = organizerFromMemberDirectory
          ? { first_name: organizerFromMemberDirectory.first_name, last_name: organizerFromMemberDirectory.last_name }
          : (() => {
              const email = (outing.organizer as any)?.email?.toLowerCase();
              const canonical = email ? emailToCanonicalName.get(email) : null;
              return canonical ?? outing.organizer;
            })();
        
        // Sort historical members: Organizer first, then alphabetically
        const sortedHistoricalMembers = [...historicalMembers].sort((a: any, b: any) => {
          const aIsOrganizer = organizerFromMemberDirectory && a.id === organizerFromMemberDirectory.id;
          const bIsOrganizer = organizerFromMemberDirectory && b.id === organizerFromMemberDirectory.id;
          
          // Organizer comes first
          if (aIsOrganizer && !bIsOrganizer) return -1;
          if (!aIsOrganizer && bIsOrganizer) return 1;
          // Then alphabetical by first name
          return (a?.first_name ?? "").localeCompare(b?.first_name ?? "");
        });
        
        // Determine the organizer ID for highlighting in the list
        const organizerMemberId = outing.organizer_member_id ?? null;
        
        // Calculate total participants
        const totalParticipantCount = isHistorical 
          ? historicalMembers.length
          : presentParticipants.length;
        
        return {
          ...outing,
          confirmedParticipants,
          presentParticipants,
          historicalMembers: sortedHistoricalMembers,
          isHistorical,
          organizerMemberId,
          totalParticipantCount,
          displayedOrganizer,
        };
      }) ?? [];
    },
    enabled: !!user && (isOrganizer || isAdmin),
  });

  const handlePhotoUpload = async (outingId: string, files: FileList) => {
    if (!files || files.length === 0) return;
    
    setUploadingOutingId(outingId);
    const uploadedUrls: string[] = [];
    
    try {
      for (const file of Array.from(files).slice(0, 4)) {
        const compressed = await imageCompression(file, {
          maxSizeMB: 0.5,
          maxWidthOrHeight: 1200,
          useWebWorker: true,
        });
        const fileExt = file.name.split(".").pop();
        const fileName = `${outingId}/${Date.now()}-${Math.random().toString(36).substring(7)}.${fileExt}`;

        const { error: uploadError } = await supabase.storage
          .from("outings_gallery")
          .upload(fileName, compressed);
          
        if (uploadError) throw uploadError;
        
        const { data: { publicUrl } } = supabase.storage
          .from("outings_gallery")
          .getPublicUrl(fileName);
          
        uploadedUrls.push(publicUrl);
      }
      
      // Get existing photos
      const { data: outing } = await supabase
        .from("outings")
        .select("photos")
        .eq("id", outingId)
        .single();
      
      const existingPhotos = outing?.photos ?? [];
      const newPhotos = [...existingPhotos, ...uploadedUrls].slice(0, 4);
      
      // Update outing with new photos
      const { error: updateError } = await supabase
        .from("outings")
        .update({ photos: newPhotos })
        .eq("id", outingId);
        
      if (updateError) throw updateError;
      
      toast.success(`${uploadedUrls.length} photo(s) ajoutée(s)`);
      refetch();
    } catch (error: any) {
      console.error("Upload error:", error);
      toast.error("Erreur lors de l'upload: " + error.message);
    } finally {
      setUploadingOutingId(null);
    }
  };

  const handlePhotoDelete = async (outingId: string, photoUrl: string, photos: string[]) => {
    if (!window.confirm("Supprimer cette photo ?")) return;
    try {
      const { error } = await supabase
        .from("outings")
        .update({ photos: (photos ?? []).filter((p) => p !== photoUrl) })
        .eq("id", outingId);
      if (error) throw error;

      const marker = "/outings_gallery/";
      const idx = photoUrl.indexOf(marker);
      if (idx !== -1) {
        await supabase.storage.from("outings_gallery").remove([decodeURIComponent(photoUrl.slice(idx + marker.length))]);
      }
      toast.success("Photo supprimée");
      refetch();
    } catch (error: any) {
      toast.error("Erreur: " + error.message);
    }
  };

  // Export all filtered outings to CSV
  const exportAllCSV = (outings: any[]) => {
    const headers = ["Date", "Type", "Lieu", "Encadrant", "Prestataire", "Nb Participants", "Participants"];
    
    const rows = outings.map((outing: any) => {
      const dateStr = format(new Date(outing.date_time), "dd/MM/yyyy", { locale: fr });
      const encadrantName = outing.displayedOrganizer && !outing.is_external
        ? `${outing.displayedOrganizer.first_name} ${outing.displayedOrganizer.last_name}`
        : "";
      
      // Get participants list
      let participantsList = "";
      if (outing.isHistorical) {
        participantsList = outing.historicalMembers
          .map((m: any) => `${m?.first_name ?? ""} ${m?.last_name ?? ""}`.trim())
          .filter(Boolean)
          .join(", ");
      } else {
        participantsList = outing.presentParticipants
          .map((r: any) => `${r.profile?.first_name ?? ""} ${r.profile?.last_name ?? ""}`.trim())
          .filter(Boolean)
          .join(", ");
      }
      
      return [
        dateStr,
        outing.outing_type,
        outing.location_details?.name || outing.location,
        encadrantName,
        outing.provider_name ?? "",
        outing.totalParticipantCount.toString(),
        `"${participantsList}"`, // Quote to handle commas in names
      ];
    });
    
    const csvContent = [
      headers.join(";"),
      ...rows.map((row: string[]) => row.join(";")),
    ].join("\n");
    
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    const dateStr = format(new Date(), "yyyy-MM-dd");
    link.download = `archives_sorties_${dateStr}.csv`;
    link.click();
  };

  const updateReportMutation = useMutation({
    mutationFn: async ({ outingId, report }: { outingId: string; report: string }) => {
      const { error } = await supabase
        .from("outings")
        .update({ session_report: report })
        .eq("id", outingId);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Compte-rendu enregistré");
      queryClient.invalidateQueries({ queryKey: ["past-outings-archives"] });
      setEditingReportId(null);
      setReportDraft("");
    },
    onError: (error: any) => {
      toast.error("Erreur: " + error.message);
    },
  });

  const handleEditReport = (outing: any) => {
    setEditingReportId(outing.id);
    setReportDraft(outing.session_report ?? "");
  };

  const handleSaveReport = (outingId: string) => {
    updateReportMutation.mutate({ outingId, report: reportDraft });
  };

  const handleCancelEdit = () => {
    setEditingReportId(null);
    setReportDraft("");
  };

  if (authLoading || roleLoading) {
    return (
      <Layout>
        <div className="flex min-h-[50vh] items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      </Layout>
    );
  }

  if (!user || (!isOrganizer && !isAdmin)) {
    navigate("/souvenirs");
    return null;
  }

  // Filter outings: exclude those with 0 participants, apply search, and encadrant filter
  const filteredOutings = pastOutings?.filter(outing => {
    // Exclude outings with 0 participants
    if (outing.totalParticipantCount === 0) return false;
    if (!matchesOrigin(outing, originFilter)) return false;
    
    // Apply search filter
    const matchesSearch = 
      outing.title.toLowerCase().includes(search.toLowerCase()) ||
      outing.location.toLowerCase().includes(search.toLowerCase());
    if (!matchesSearch) return false;
    
    // Apply encadrant filter (organizer or co-instructor)
    if (selectedEncadrant !== "all") {
      const organizerName = outing.displayedOrganizer && !outing.is_external
        ? `${outing.displayedOrganizer.first_name} ${outing.displayedOrganizer.last_name}`
        : "";
      const isCoInstructor = outing.co_instructors?.some(
        (ci: any) => ci.profile &&
          `${ci.profile.first_name} ${ci.profile.last_name}` === selectedEncadrant
      );
      if (organizerName !== selectedEncadrant && !isCoInstructor) return false;
    }
    
    return true;
  }) ?? [];

  // Extract unique encadrants from all outings (organizers + co-instructors)
  const uniqueEncadrants = Array.from(
    new Set([
      ...(pastOutings
        ?.filter(o => o.totalParticipantCount > 0 && o.displayedOrganizer && !o.is_external)
        .map(o => `${o.displayedOrganizer.first_name} ${o.displayedOrganizer.last_name}`)
        .filter(Boolean) ?? []),
      ...(pastOutings
        ?.flatMap(o => o.co_instructors ?? [])
        .filter((ci: any) => ci.profile)
        .map((ci: any) => `${ci.profile.first_name} ${ci.profile.last_name}`) ?? []),
    ])
  ).sort();

  // For historical outings: all participants are considered present
  // For regular outings: use confirmed/present from reservations
  const totalConfirmed = filteredOutings?.reduce((acc, o) => 
    acc + (o.isHistorical ? o.totalParticipantCount : o.confirmedParticipants.length), 0
  ) ?? 0;
  const totalPresent = filteredOutings?.reduce((acc, o) => 
    acc + (o.isHistorical ? o.totalParticipantCount : o.presentParticipants.length), 0
  ) ?? 0;
  const presenceRate = totalConfirmed > 0 ? Math.round((totalPresent / totalConfirmed) * 100) : 0;

  return (
    <Layout>
      <section className="py-12">
        <div className="container mx-auto px-4">
          <div className="mb-8">
            <h1 className="text-3xl font-bold text-foreground">Archives</h1>
            <p className="text-muted-foreground">
              Historique complet des sorties avec comptes-rendus
            </p>
          </div>

          {/* Filters */}
          <div className="mb-6 flex flex-wrap items-center gap-4">
            <div className="relative w-full max-w-md sm:w-auto sm:flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Rechercher une sortie..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-10"
              />
            </div>
            <Select value={selectedYear} onValueChange={setSelectedYear}>
              <SelectTrigger className="w-[140px]">
                <SelectValue placeholder="Année" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Toutes</SelectItem>
                {years.map(year => (
                  <SelectItem key={year} value={year.toString()}>{year}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={selectedEncadrant} onValueChange={setSelectedEncadrant}>
              <SelectTrigger className="w-[180px]">
                <SelectValue placeholder="Encadrant" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Tous les encadrants</SelectItem>
                {uniqueEncadrants.map(name => (
                  <SelectItem key={name} value={name}>{name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {(originFilter !== "all" || pastOutings?.some((o) => o.is_external)) && (
              <OutingOriginFilter value={originFilter} onChange={setOriginFilter} />
            )}
            {filteredOutings.length > 0 && (
              <Button 
                variant="outline" 
                size="sm"
                onClick={() => exportAllCSV(filteredOutings)}
                className="ml-auto"
              >
                <Download className="h-4 w-4 mr-2" />
                Export CSV ({filteredOutings.length})
              </Button>
            )}
          </div>

          {/* Stats summary */}
          <div className="mb-6 grid gap-4 sm:grid-cols-3">
            <Card className="shadow-card">
              <CardContent className="p-4">
                <p className="text-sm text-muted-foreground">Sorties archivées</p>
                <p className="text-2xl font-bold text-foreground">{filteredOutings.length}</p>
              </CardContent>
            </Card>
            <Card className="shadow-card">
              <CardContent className="p-4">
                <p className="text-sm text-muted-foreground">Participations totales</p>
                <p className="text-2xl font-bold text-foreground">{totalConfirmed}</p>
              </CardContent>
            </Card>
            <Card className="shadow-card">
              <CardContent className="p-4">
                <p className="text-sm text-muted-foreground">Taux de présence</p>
                <p className="text-2xl font-bold text-foreground">{presenceRate}%</p>
              </CardContent>
            </Card>
          </div>

          {isLoading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-8 w-8 animate-spin text-primary" />
            </div>
          ) : filteredOutings.length === 0 ? (
            <Card className="border-dashed">
              <CardContent className="flex flex-col items-center justify-center py-12">
                <FileText className="mb-4 h-12 w-12 text-muted-foreground/50" />
                <p className="text-center text-muted-foreground">
                  Aucune sortie archivée.
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-4">
              {filteredOutings.map((outing) => (
                <Card key={outing.id} className="shadow-card animate-fade-in">
                  <CardContent className="p-6">
                    <div className="flex flex-wrap items-start justify-between gap-4 mb-4">
                      <div>
                        <div className="flex flex-wrap items-center gap-2 mb-2">
                          <Badge variant="secondary">{outing.outing_type}</Badge>
                          {outing.is_external && <ExternalOutingBadge />}
                          <span className="text-sm text-muted-foreground">
                            {format(new Date(outing.date_time), "d MMMM yyyy", { locale: fr })}
                          </span>
                        </div>
                        <h3 className="text-xl font-semibold text-foreground">{outing.title}</h3>
                        <div className="flex items-center gap-2 text-sm text-muted-foreground mt-1">
                          <MapPin className="h-4 w-4 text-primary" />
                          {outing.location_details?.name || outing.location}
                          {outing.displayedOrganizer && (
                            <span className="ml-4">
                              {outing.is_external ? `Prestataire : ${outing.provider_name} · Référent club` : "Encadrant"}: {formatFullName(outing.displayedOrganizer.first_name, outing.displayedOrganizer.last_name)}
                            </span>
                          )}
                          {outing.co_instructors?.length > 0 && (
                            <span className="ml-2">
                              · Co-encadrant: {formatFullName(outing.co_instructors[0].profile.first_name, outing.co_instructors[0].profile.last_name)}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex gap-2">
                        {outing.isHistorical && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setEditingHistoricalOuting(outing)}
                          >
                            <Pencil className="h-4 w-4 mr-2" />
                            Modifier
                          </Button>
                        )}
                        <Dialog
                          open={openDialog?.id === outing.id}
                          onOpenChange={(open) => {
                            if (open) setOpenDialog({ id: outing.id, tab: "participants" });
                            else {
                              setOpenDialog(null);
                              handleCancelEdit();
                            }
                          }}
                        >
                          <DialogTrigger asChild>
                            <Button variant="ocean" size="sm">
                              Voir détails
                            </Button>
                          </DialogTrigger>
                          <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
                            <DialogHeader>
                              <DialogTitle className="flex items-center gap-2">
                                <Badge variant="secondary">{outing.outing_type}</Badge>
                          {outing.is_external && <ExternalOutingBadge />}
                                {outing.title}
                              </DialogTitle>
                            </DialogHeader>
                            
                            <Tabs
                              value={openDialog?.id === outing.id ? openDialog.tab : "participants"}
                              onValueChange={(tab) => setOpenDialog({ id: outing.id, tab })}
                              className="mt-4"
                            >
                              <TabsList className="grid w-full grid-cols-3">
                                <TabsTrigger value="participants">Participants</TabsTrigger>
                                <TabsTrigger value="photos">Photos</TabsTrigger>
                                <TabsTrigger value="report">Compte-rendu</TabsTrigger>
                              </TabsList>
                              
                              <TabsContent value="participants" className="mt-4">
                                {outing.isHistorical ? (
                                  // Historical outing: show members from club_members_directory
                                  <>
                                    <div className="flex items-center justify-between mb-4">
                                      <h4 className="font-medium flex items-center gap-2">
                                        <Users className="h-4 w-4 text-primary" />
                                        Participants ({outing.totalParticipantCount})
                                      </h4>
                                      <Badge variant="outline" className="text-xs">Sortie historique</Badge>
                                    </div>
                                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                                      {[...outing.historicalMembers].sort((a: any, b: any) => {
                                        const rankOf = (m: any) => {
                                          if (outing.organizerMemberId && m.id === outing.organizerMemberId) return 0;
                                          if (outing.co_instructors?.some((ci: any) => ci.profile?.first_name === m.first_name && ci.profile?.last_name === m.last_name)) return 1;
                                          return 2;
                                        };
                                        return rankOf(a) - rankOf(b);
                                      }).map((member: any) => {
                                        const initials = `${member?.first_name?.[0] ?? ""}${member?.last_name?.[0] ?? ""}`;
                                        const isOrganizer = outing.organizerMemberId && member.id === outing.organizerMemberId;
                                        const isCoInstructor = outing.co_instructors?.some(
                                          (ci: any) => ci.profile &&
                                            ci.profile.first_name === member.first_name &&
                                            ci.profile.last_name === member.last_name
                                        );

                                        let badgeText = "Présent";
                                        let badgeVariant: "default" | "secondary" | "outline" = "default";
                                        let cardStyle = "border-emerald-500/50 bg-emerald-500/10";
                                        let avatarStyle = "bg-primary/10 text-primary";

                                        if (isOrganizer) {
                                          badgeText = "Organisateur";
                                          badgeVariant = "outline";
                                          cardStyle = "border-primary bg-primary/15 ring-2 ring-primary/30";
                                          avatarStyle = "bg-primary text-primary-foreground";
                                        } else if (isCoInstructor) {
                                          badgeText = "Co-encadrant";
                                          badgeVariant = "outline";
                                          cardStyle = "border-primary bg-primary/15 ring-2 ring-primary/30";
                                          avatarStyle = "bg-primary text-primary-foreground";
                                        }
                                        
                                        return (
                                          <div
                                            key={member.id}
                                            className={`flex items-center gap-2 rounded-lg border p-2 min-w-0 ${cardStyle}`}
                                          >
                                            <Avatar className="h-10 w-10 shrink-0">
                                              <AvatarFallback className={`text-sm ${avatarStyle}`}>
                                                {initials}
                                              </AvatarFallback>
                                            </Avatar>
                                            <div className="min-w-0 flex-1">
                                              <p className="text-sm font-medium text-foreground break-words leading-tight">
                                                {formatFullName(member?.first_name, member?.last_name)}
                                              </p>
                                              <Badge
                                                variant={badgeVariant}
                                                className={`text-xs ${isOrganizer ? "border-primary text-primary font-semibold" : ""}`}
                                              >
                                                {badgeText}
                                              </Badge>
                                            </div>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  </>
                                ) : (
                                  // Regular outing: show reservations
                                  <>
                                    <div className="flex items-center justify-between mb-4">
                                      <h4 className="font-medium flex items-center gap-2">
                                        <Users className="h-4 w-4 text-primary" />
                                        Participants ({outing.presentParticipants.length}/{outing.confirmedParticipants.length} présents)
                                      </h4>
                                    </div>
                                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                                      {outing.confirmedParticipants.map((r: any) => {
                                        const profile = r.profile;
                                        const initials = `${profile?.first_name?.[0] ?? ""}${profile?.last_name?.[0] ?? ""}`;
                                        return (
                                          <div
                                            key={r.id}
                                            className={`flex items-center gap-2 rounded-lg border p-2 min-w-0 ${
                                              r.is_present
                                                ? "border-emerald-500/50 bg-emerald-500/10"
                                                : "border-border bg-muted/30 opacity-60"
                                            }`}
                                          >
                                            <Avatar className="h-10 w-10 shrink-0">
                                              <AvatarImage src={profile?.avatar_url ?? undefined} />
                                              <AvatarFallback className="bg-primary/10 text-primary text-sm">
                                                {initials}
                                              </AvatarFallback>
                                            </Avatar>
                                            <div className="min-w-0 flex-1">
                                              <p className="text-sm font-medium text-foreground break-words leading-tight">
                                                {formatFullName(profile?.first_name, profile?.last_name)}
                                              </p>
                                              <Badge
                                                variant={r.is_present ? "default" : "outline"}
                                                className="text-xs"
                                              >
                                                {r.is_present ? "Présent" : "Absent"}
                                              </Badge>
                                            </div>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  </>
                                )}
                              </TabsContent>
                              
                              <TabsContent value="photos" className="mt-4">
                                <div className="flex items-center justify-between mb-4">
                                  <h4 className="font-medium flex items-center gap-2">
                                    <Image className="h-4 w-4 text-primary" />
                                    Galerie ({outing.photos?.length ?? 0}/4)
                                  </h4>
                                  {(outing.photos?.length ?? 0) < 4 && (
                                    <label className="cursor-pointer">
                                      <input
                                        type="file"
                                        accept="image/*"
                                        multiple
                                        className="hidden"
                                        onChange={(e) => e.target.files && handlePhotoUpload(outing.id, e.target.files)}
                                        disabled={uploadingOutingId === outing.id}
                                      />
                                      <Button variant="outline" size="sm" asChild disabled={uploadingOutingId === outing.id}>
                                        <span>
                                          <Upload className="h-4 w-4 mr-2" />
                                          {uploadingOutingId === outing.id ? "Upload..." : "Ajouter photos"}
                                        </span>
                                      </Button>
                                    </label>
                                  )}
                                </div>
                                {outing.photos && outing.photos.length > 0 ? (
                                  <div className="grid grid-cols-2 gap-3">
                                    {outing.photos.map((photo: string, idx: number) => (
                                      <div
                                        key={idx}
                                        className="relative aspect-video rounded-lg overflow-hidden bg-muted cursor-zoom-in"
                                        onClick={() => setZoomedPhoto(photo)}
                                      >
                                        <img
                                          src={photo}
                                          alt={`Photo ${idx + 1}`}
                                          className="w-full h-full object-cover hover:scale-105 transition-transform duration-200"
                                        />
                                        <Button
                                          variant="destructive"
                                          size="icon"
                                          className="absolute right-1 top-1 h-7 w-7"
                                          aria-label="Supprimer la photo"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handlePhotoDelete(outing.id, photo, outing.photos);
                                          }}
                                        >
                                          <Trash2 className="h-4 w-4" />
                                        </Button>
                                      </div>
                                    ))}
                                  </div>
                                ) : (
                                  <p className="text-center text-muted-foreground py-8">
                                    Aucune photo pour cette sortie
                                  </p>
                                )}
                              </TabsContent>
                              
                              <TabsContent value="report" className="mt-4">
                                <div className="flex items-center justify-between mb-3">
                                  <h4 className="font-medium flex items-center gap-2">
                                    <FileText className="h-4 w-4 text-primary" />
                                    Compte-rendu de séance
                                  </h4>
                                  {editingReportId !== outing.id && (
                                    <Button 
                                      variant="outline" 
                                      size="sm" 
                                      onClick={() => handleEditReport(outing)}
                                    >
                                      <Edit className="h-4 w-4 mr-2" />
                                      {outing.session_report ? "Modifier" : "Rédiger"}
                                    </Button>
                                  )}
                                </div>
                                {editingReportId === outing.id ? (
                                  <div className="space-y-3">
                                    <Textarea
                                      value={reportDraft}
                                      onChange={(e) => setReportDraft(e.target.value)}
                                      placeholder="Rédigez le compte-rendu de la sortie..."
                                      rows={8}
                                      className="resize-none"
                                    />
                                    <div className="flex gap-2 justify-end">
                                      <Button 
                                        variant="outline" 
                                        size="sm" 
                                        onClick={handleCancelEdit}
                                      >
                                        <X className="h-4 w-4 mr-2" />
                                        Annuler
                                      </Button>
                                      <Button 
                                        variant="ocean" 
                                        size="sm" 
                                        onClick={() => handleSaveReport(outing.id)}
                                        disabled={updateReportMutation.isPending}
                                      >
                                        <Save className="h-4 w-4 mr-2" />
                                        {updateReportMutation.isPending ? "Enregistrement..." : "Enregistrer"}
                                      </Button>
                                    </div>
                                  </div>
                                ) : outing.session_report ? (
                                  <div className="rounded-lg border border-border bg-muted/30 p-4 whitespace-pre-wrap">
                                    {outing.session_report}
                                  </div>
                                ) : (
                                  <p className="text-center text-muted-foreground py-8">
                                    Aucun compte-rendu renseigné
                                  </p>
                                )}
                              </TabsContent>
                            </Tabs>
                          </DialogContent>
                        </Dialog>
                      </div>
                    </div>

                    {/* Photo thumbnails */}
                    {outing.photos && outing.photos.length > 0 && (
                      <div className="grid grid-cols-4 gap-2 mb-3">
                        {outing.photos.map((photo: string, idx: number) => (
                          <div
                            key={idx}
                            className="aspect-square rounded-md overflow-hidden bg-muted min-w-0 cursor-zoom-in"
                            onClick={() => setZoomedPhoto(photo)}
                          >
                            <img
                              src={photo}
                              alt={`Photo ${idx + 1}`}
                              className="h-full w-full object-cover hover:scale-105 transition-transform duration-200"
                            />
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Quick stats */}
                    <div className="flex flex-wrap gap-4 text-sm">
                      <span className="flex items-center gap-2 text-muted-foreground">
                        <Users className="h-4 w-4" />
                        {outing.isHistorical
                          ? `${outing.totalParticipantCount} présents`
                          : `${outing.presentParticipants.length}/${outing.confirmedParticipants.length} présents`
                        }
                      </span>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 rounded-full text-xs"
                        onClick={() => {
                          setOpenDialog({ id: outing.id, tab: "report" });
                          handleEditReport(outing);
                        }}
                      >
                        <FileText className="h-3 w-3 mr-1" />
                        {outing.session_report ? "Modifier le compte-rendu" : "Rédiger le compte-rendu"}
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 rounded-full text-xs"
                        onClick={() => setOpenDialog({ id: outing.id, tab: "photos" })}
                      >
                        <Image className="h-3 w-3 mr-1" />
                        Photos ({outing.photos?.length ?? 0}/4)
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      </section>

      {editingHistoricalOuting && (
        <EditHistoricalOutingDialog
          outing={editingHistoricalOuting}
          open={!!editingHistoricalOuting}
          onOpenChange={(open) => { if (!open) setEditingHistoricalOuting(null); }}
        />
      )}

      {/* Photo lightbox */}
      <Dialog open={!!zoomedPhoto} onOpenChange={(open) => !open && setZoomedPhoto(null)}>
        <DialogContent className="max-w-4xl p-2 bg-black/90 border-0 [&>button]:text-white">
          <img src={zoomedPhoto ?? ""} alt="Photo agrandie" className="w-full h-auto max-h-[85vh] object-contain rounded" />
        </DialogContent>
      </Dialog>
    </Layout>
  );
};

export default Archives;
