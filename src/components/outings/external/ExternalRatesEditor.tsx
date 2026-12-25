import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { useSaveProviderRates, useUpdateProviderPhoto, type ExternalProvider } from "@/hooks/useExternalOutings";
import { parsePrice } from "@/lib/externalOuting";

interface ExternalRatesEditorProps {
  provider: ExternalProvider;
  onSaved: (memberPrice: number) => void;
}

const isAmount = (value: string) => /^\d{1,5}([.,]\d{1,2})?$/.test(value.trim());
const toInput = (value: number) => String(value).replace(".", ",");

/** Photo, capacité, participation fixe des adhérents et coût du bateau par départ. */
const ExternalRatesEditor = ({ provider, onSaved }: ExternalRatesEditorProps) => {
  const saveRates = useSaveProviderRates();
  const updatePhoto = useUpdateProviderPhoto();
  const [memberPrice, setMemberPrice] = useState(toInput(provider.member_price));
  const [capacity, setCapacity] = useState(provider.max_participants ? String(provider.max_participants) : "");
  const [rows, setRows] = useState<{ id?: string; label: string; cost: string }[]>(
    provider.rates.map((r) => ({ id: r.id, label: r.label, cost: toInput(r.boat_cost) }))
  );

  const setRow = (index: number, patch: Partial<{ label: string; cost: string }>) =>
    setRows(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));

  const capacityValid = !capacity.trim() || (/^\d{1,3}$/.test(capacity.trim()) && Number(capacity) >= 1 && Number(capacity) <= 100);
  const valid = isAmount(memberPrice) && capacityValid && rows.every((r) => r.label.trim().length >= 2 && isAmount(r.cost));

  const save = () => {
    const price = parsePrice(memberPrice) ?? 0;
    const keptIds = rows.map((r) => r.id);
    saveRates.mutate(
      {
        providerId: provider.id,
        memberPrice: price,
        maxParticipants: capacity.trim() ? Number(capacity) : null,
        rates: rows.map((r) => ({ id: r.id, label: r.label.trim(), boat_cost: parsePrice(r.cost) ?? 0 })),
        removedIds: provider.rates.map((r) => r.id).filter((id) => !keptIds.includes(id)),
      },
      { onSuccess: () => onSaved(price) }
    );
  };

  return (
    <div className="space-y-3 rounded-md border border-dashed p-3">
      <div className="flex items-center gap-3">
        <Avatar className="h-14 w-14">
          <AvatarImage src={provider.photo ?? undefined} alt={`Photo de ${provider.name}`} className="object-cover" />
          <AvatarFallback>{provider.name.charAt(0).toUpperCase()}</AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1 space-y-1">
          <Label htmlFor="provider-photo">Photo du prestataire (visible des membres)</Label>
          <Input
            id="provider-photo"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            disabled={updatePhoto.isPending}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) updatePhoto.mutate({ providerId: provider.id, file });
              e.target.value = "";
            }}
          />
        </div>
        {provider.photo && (
          <Button type="button" variant="ghost" size="icon" title="Retirer la photo" disabled={updatePhoto.isPending} onClick={() => updatePhoto.mutate({ providerId: provider.id, file: null })}>
            <Trash2 className="h-4 w-4" />
          </Button>
        )}
      </div>
      <div className="space-y-1">
        <Label htmlFor="rates-member-price">Participation par adhérent (€), par défaut pour les nouvelles sorties</Label>
        <Input id="rates-member-price" inputMode="decimal" className="max-w-[140px]" value={memberPrice} onChange={(e) => setMemberPrice(e.target.value)} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="rates-capacity">Participants maximum par sortie, prestataire non compris</Label>
        <Input id="rates-capacity" inputMode="numeric" placeholder="Sans limite" className="max-w-[140px]" value={capacity} onChange={(e) => setCapacity(e.target.value)} />
      </div>
      <p className="text-sm font-medium">Coût du bateau par départ</p>
      {rows.map((row, i) => (
        <div key={row.id ?? `new-${i}`} className="flex gap-2">
          <Input aria-label={`Départ ${i + 1}`} placeholder="Départ" maxLength={80} value={row.label} onChange={(e) => setRow(i, { label: e.target.value })} />
          <Input aria-label={`Coût du bateau, départ ${i + 1}`} placeholder="300" inputMode="decimal" className="w-24" value={row.cost} onChange={(e) => setRow(i, { cost: e.target.value })} />
          <Button type="button" variant="ghost" size="icon" title="Retirer ce départ" onClick={() => setRows(rows.filter((_, j) => j !== i))}>
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => setRows([...rows, { label: "", cost: "" }])}>
          <Plus className="mr-1 h-4 w-4" />
          Ajouter un départ
        </Button>
        <Button type="button" size="sm" onClick={save} disabled={!valid || saveRates.isPending}>
          {saveRates.isPending ? "Enregistrement..." : "Enregistrer les tarifs"}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">Les sorties déjà créées gardent leur participation et leur coût d'origine.</p>
    </div>
  );
};

export default ExternalRatesEditor;
