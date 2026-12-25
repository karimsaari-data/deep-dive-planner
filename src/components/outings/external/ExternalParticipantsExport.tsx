import { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { Outing } from "@/hooks/useOutings";
import { fetchParticipantsExport } from "@/hooks/useExternalOutings";
import { downloadXlsx } from "@/lib/exportXlsx";
import { toDateInput } from "@/lib/externalOuting";

/** Liste des inscrits confirmés, à transmettre au prestataire (référent et administrateurs). */
const ExternalParticipantsExport = ({ outing, count }: { outing: Outing; count: number }) => {
  const [exporting, setExporting] = useState(false);

  const handleExport = async () => {
    setExporting(true);
    try {
      const rows = await fetchParticipantsExport(outing.id);
      if (!rows.length) {
        toast.error("Aucun participant confirmé à exporter");
        return;
      }
      const date = new Date(outing.date_time);
      await downloadXlsx(`participants_${toDateInput(date)}.xlsx`, [
        {
          name: "Participants",
          columns: [
            { header: "Nom", width: 22 },
            { header: "Prénom", width: 18 },
            { header: "Téléphone", width: 18 },
            { header: "Niveau d'apnée", width: 18 },
            { header: "Contact d'urgence", width: 26 },
            { header: "Tél. d'urgence", width: 18 },
          ],
          rows: rows.map((r) => [
            r.last_name,
            r.first_name,
            r.phone,
            r.apnea_level,
            r.emergency_contact_name,
            r.emergency_contact_phone,
          ]),
        },
        {
          name: "Sortie",
          columns: [{ header: "Sortie", width: 22 }, { header: outing.title, width: 50 }],
          rows: [
            ["Date", date.toLocaleString("fr-FR", { dateStyle: "full", timeStyle: "short" })],
            ["Lieu", outing.location_details?.name || outing.location],
            ["Prestataire", outing.provider_name ?? ""],
            ["Participants confirmés", rows.length],
            ["Places maximum", outing.max_participants],
          ],
        },
      ]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Erreur lors de l'export");
    } finally {
      setExporting(false);
    }
  };

  return (
    <Button variant="outline" size="sm" className="gap-2" onClick={handleExport} disabled={exporting || count === 0}>
      {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
      Liste pour le prestataire
    </Button>
  );
};

export default ExternalParticipantsExport;
