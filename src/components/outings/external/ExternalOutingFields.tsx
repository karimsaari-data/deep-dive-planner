import { useState } from "react";
import { Plus, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useCreateExternalProvider, useExternalProviders, type OutingProviderCost } from "@/hooks/useExternalOutings";
import ExternalRatesEditor from "@/components/outings/external/ExternalRatesEditor";
import { clubContribution, formatPrice, insuranceWarning, parsePrice, type ExternalOutingErrors, type ExternalOutingValues } from "@/lib/externalOuting";

interface ExternalOutingFieldsProps {
  values: ExternalOutingValues;
  onChange: (values: ExternalOutingValues) => void;
  errors: ExternalOutingErrors;
  /** Nom affiché quand le prestataire est figé (des membres sont déjà inscrits) */
  lockedProviderName?: string | null;
  /** Le lien HelloAsso n'est modifiable que par les organisateurs et administrateurs */
  canEditLink?: boolean;
  /** Participation adhérent et tarifs bateau : organisateurs et administrateurs */
  canManageRates?: boolean;
  /** Coût déjà enregistré pour la sortie (modification) : prioritaire sur le tarif actuel */
  savedCost?: OutingProviderCost | null;
  maxParticipants?: number;
  /** Date de la sortie : la RC pro doit la couvrir */
  outingDate?: Date;
}

const FieldError = ({ message }: { message?: string }) =>
  message ? <p role="alert" className="text-sm font-medium text-destructive">{message}</p> : null;

const EMPTY_PROVIDER = { name: "", contact_name: "", phone: "", email: "", website: "" };

const ExternalOutingFields = ({
  values,
  onChange,
  errors,
  lockedProviderName,
  canEditLink = true,
  canManageRates = false,
  savedCost,
  maxParticipants,
  outingDate,
}: ExternalOutingFieldsProps) => {
  const { data: providers, isLoading } = useExternalProviders();
  const createProvider = useCreateExternalProvider();
  const [adding, setAdding] = useState(false);
  const [editingRates, setEditingRates] = useState(false);
  const [draft, setDraft] = useState(EMPTY_PROVIDER);

  const set = (key: keyof ExternalOutingValues, value: string) => onChange({ ...values, [key]: value });
  const selected = providers?.find((p) => p.id === values.providerId);
  const rate = selected?.rates.find((r) => r.id === values.rateId);
  const boatCost =
    savedCost && (savedCost.rate_id ?? "") === values.rateId ? Number(savedCost.boat_cost) : rate ? Number(rate.boat_cost) : null;
  const price = errors.price ? 0 : parsePrice(values.price) || 0;

  // Changer de prestataire reprend sa participation adhérent et remet le départ à choisir
  const selectProvider = (id: string) => {
    const provider = providers?.find((p) => p.id === id);
    onChange({
      ...values,
      providerId: id,
      rateId: "",
      price: provider ? String(provider.member_price).replace(".", ",") : values.price,
    });
    setEditingRates(false);
  };

  const insuranceMessage = selected ? insuranceWarning(selected.insurance_expiry, outingDate) : null;
  const draftWebsiteInvalid = !!draft.website.trim() && !/^https?:\/\/[^\s<>"']+$/i.test(draft.website.trim());

  const saveProvider = () => {
    const clean = (v: string) => v.trim() || null;
    createProvider.mutate(
      {
        name: draft.name.trim(),
        contact_name: clean(draft.contact_name),
        phone: clean(draft.phone),
        email: clean(draft.email),
        website: clean(draft.website),
      },
      {
        onSuccess: ({ id, member_price }) => {
          // Nouveau prestataire : participation par défaut de la base (20 €)
          onChange({ ...values, providerId: id, rateId: "", price: String(member_price).replace(".", ",") });
          setDraft(EMPTY_PROVIDER);
          setAdding(false);
        },
      }
    );
  };

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="ext-provider">Prestataire</Label>
        {lockedProviderName ? (
          <p className="rounded-md border bg-muted/50 px-3 py-2 text-sm">
            {lockedProviderName}
            <span className="block text-xs text-muted-foreground">Non modifiable : des membres sont déjà inscrits.</span>
          </p>
        ) : (
          <div className="flex gap-2">
            <Select value={values.providerId} onValueChange={selectProvider}>
              <SelectTrigger id="ext-provider">
                <SelectValue placeholder={isLoading ? "Chargement..." : providers?.some((p) => p.is_active) ? "Sélectionner un prestataire" : "Aucun prestataire enregistré"} />
              </SelectTrigger>
              <SelectContent>
                {providers?.filter((p) => p.is_active || p.id === values.providerId).map((p) => (
                  <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button type="button" variant="outline" onClick={() => setAdding((v) => !v)}>
              <Plus className="mr-1 h-4 w-4" />
              Nouveau
            </Button>
          </div>
        )}
        <FieldError message={errors.providerId} />
        {insuranceMessage && <p className="text-sm font-medium text-destructive">{insuranceMessage}</p>}
      </div>

      {adding && !lockedProviderName && (
        <div className="space-y-3 rounded-md border border-dashed p-3">
          <p className="text-sm font-medium">Nouveau prestataire</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input aria-label="Nom du prestataire" placeholder="Nom (obligatoire)" maxLength={120} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            <Input aria-label="Personne à contacter" placeholder="Personne à contacter" value={draft.contact_name} onChange={(e) => setDraft({ ...draft, contact_name: e.target.value })} />
            <Input aria-label="Téléphone du prestataire" type="tel" placeholder="Téléphone" value={draft.phone} onChange={(e) => setDraft({ ...draft, phone: e.target.value })} />
            <Input aria-label="E-mail du prestataire" type="email" placeholder="E-mail" value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} />
            <Input aria-label="Site web du prestataire" className="sm:col-span-2" placeholder="Site web (https://...)" value={draft.website} onChange={(e) => setDraft({ ...draft, website: e.target.value })} />
          </div>
          {draftWebsiteInvalid && <FieldError message="L'adresse du site doit commencer par https://" />}
          <p className="text-xs text-muted-foreground">Ces coordonnées seront visibles des membres sur la page de la sortie.</p>
          <Button
            type="button"
            size="sm"
            onClick={saveProvider}
            disabled={draft.name.trim().length < 2 || draftWebsiteInvalid || createProvider.isPending}
          >
            {createProvider.isPending ? "Ajout..." : "Ajouter le prestataire"}
          </Button>
        </div>
      )}

      {selected && (
        <div className="space-y-2">
          <Label htmlFor="ext-rate">Départ (tarif du bateau)</Label>
          <div className="flex gap-2">
            <Select value={values.rateId} onValueChange={(v) => set("rateId", v)} disabled={!!savedCost && !canEditLink}>
              <SelectTrigger id="ext-rate">
                <SelectValue placeholder={selected.rates.length ? "Sélectionner le départ" : "Aucun tarif enregistré"} />
              </SelectTrigger>
              <SelectContent>
                {selected.rates.map((r) => (
                  <SelectItem key={r.id} value={r.id}>{r.label} : {formatPrice(r.boat_cost)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {canManageRates && (
              <Button type="button" variant="outline" onClick={() => setEditingRates((v) => !v)}>
                <Settings2 className="mr-1 h-4 w-4" />
                Tarifs
              </Button>
            )}
          </div>
          {editingRates && (
            <ExternalRatesEditor
              key={selected.id}
              provider={selected}
              onSaved={(memberPrice) => {
                onChange({ ...values, price: String(memberPrice).replace(".", ",") });
                setEditingRates(false);
              }}
            />
          )}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="ext-price">Participation par adhérent (€)</Label>
          <Input id="ext-price" inputMode="decimal" placeholder="45" value={values.price} onChange={(e) => set("price", e.target.value)} />
          <FieldError message={errors.price} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="ext-link">Lien de paiement HelloAsso</Label>
          <Input
            id="ext-link"
            type="url"
            placeholder="https://www.helloasso.com/..."
            value={values.helloassoUrl}
            onChange={(e) => set("helloassoUrl", e.target.value)}
            disabled={!canEditLink}
          />
          <FieldError message={errors.helloassoUrl} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="ext-pay-deadline">Règlement avant le</Label>
          <Input id="ext-pay-deadline" type="date" value={values.paymentDeadline} onChange={(e) => set("paymentDeadline", e.target.value)} />
          <FieldError message={errors.paymentDeadline} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="ext-cancel-deadline">Annulation possible jusqu'au</Label>
          <Input id="ext-cancel-deadline" type="date" value={values.cancellationDeadline} onChange={(e) => set("cancellationDeadline", e.target.value)} />
          <FieldError message={errors.cancellationDeadline} />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Prix à renseigner seulement si le club collecte via HelloAsso. Paiement direct au prestataire : laissez vide et précisez-le dans les conditions.
        {!canEditLink && " Seuls les organisateurs et administrateurs peuvent modifier le lien."}
      </p>

      {boatCost !== null && !!maxParticipants && (
        <p className="rounded-md bg-muted/50 p-3 text-sm">
          Bateau : <strong>{formatPrice(boatCost)}</strong>. Sortie complète ({maxParticipants} places) : participations{" "}
          {formatPrice(price * maxParticipants)}, complément de l'association{" "}
          <strong>{formatPrice(clubContribution(boatCost, price, maxParticipants))}</strong>. Chaque place vide ajoute {formatPrice(price)}.
          <span className="block text-xs text-muted-foreground">Visible du référent, des organisateurs et des administrateurs seulement.</span>
        </p>
      )}

      <div className="space-y-2">
        <Label htmlFor="ext-conditions">Conditions (annulation, matériel, niveau requis...)</Label>
        <Textarea id="ext-conditions" maxLength={2000} value={values.conditions} onChange={(e) => set("conditions", e.target.value)} />
        <FieldError message={errors.conditions} />
      </div>
    </div>
  );
};

export default ExternalOutingFields;
