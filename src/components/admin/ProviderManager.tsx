import { useState } from "react";
import { ExternalLink, FileText, Loader2, Pencil, Plus, Settings2 } from "lucide-react";
import { toast } from "sonner";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import ExternalRatesEditor from "@/components/outings/external/ExternalRatesEditor";
import {
  getInsuranceDocumentUrl,
  useExternalProviders,
  useProviderStats,
  useSaveProvider,
  type ExternalProvider,
  type ProviderStats,
} from "@/hooks/useExternalOutings";
import { formatDateOnly, formatPrice, insuranceStatus, type InsuranceStatus } from "@/lib/externalOuting";

const INSURANCE_BADGE: Record<InsuranceStatus, { label: string; className: string }> = {
  missing: { label: "RC pro non renseignée", className: "bg-orange-600 text-white hover:bg-orange-600" },
  expired: { label: "RC pro expirée", className: "bg-destructive text-destructive-foreground hover:bg-destructive" },
  soon: { label: "RC pro bientôt expirée", className: "bg-orange-600 text-white hover:bg-orange-600" },
  ok: { label: "RC pro à jour", className: "bg-emerald-600 text-white hover:bg-emerald-600" },
};

const FIELDS = [
  { key: "name", label: "Nom (obligatoire)", type: "text" },
  { key: "contact_name", label: "Personne à contacter", type: "text" },
  { key: "phone", label: "Téléphone", type: "tel" },
  { key: "email", label: "E-mail", type: "email" },
  { key: "website", label: "Site web", type: "url" },
  { key: "siret", label: "SIRET", type: "text" },
  { key: "insurance_company", label: "Assureur RC pro", type: "text" },
  { key: "insurance_expiry", label: "Fin de validité RC pro", type: "date" },
] as const;

type FormValues = Record<(typeof FIELDS)[number]["key"], string>;

const toFormValues = (provider: ExternalProvider | null): FormValues =>
  Object.fromEntries(FIELDS.map(({ key }) => [key, provider?.[key] ?? ""])) as FormValues;

const validate = (values: FormValues): string | null => {
  if (values.name.trim().length < 2) return "Le nom est obligatoire";
  if (values.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim())) return "E-mail invalide";
  if (values.website.trim() && !/^https?:\/\/[^\s<>"']+$/i.test(values.website.trim())) return "L'adresse du site doit commencer par https://";
  if (values.siret.trim() && !/^\d{14}$/.test(values.siret.replace(/\s/g, ""))) return "Le SIRET compte 14 chiffres";
  return null;
};

const ProviderDialog = ({ provider, onClose }: { provider: ExternalProvider | null; onClose: () => void }) => {
  const saveProvider = useSaveProvider();
  const [values, setValues] = useState(() => toFormValues(provider));
  const [document, setDocument] = useState<File | null>(null);
  const error = validate(values);

  const save = () => {
    const clean = (v: string) => v.trim() || null;
    saveProvider.mutate(
      {
        id: provider?.id,
        values: {
          name: values.name.trim(),
          contact_name: clean(values.contact_name),
          phone: clean(values.phone),
          email: clean(values.email),
          website: clean(values.website),
          siret: clean(values.siret.replace(/\s/g, "")),
          insurance_company: clean(values.insurance_company),
          insurance_expiry: clean(values.insurance_expiry),
        },
        document,
        previousDocument: provider?.insurance_document_path ?? null,
      },
      { onSuccess: onClose }
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{provider ? "Modifier le prestataire" : "Nouveau prestataire"}</DialogTitle>
          <DialogDescription>
            Le nom, le contact, le téléphone, l'e-mail et le site sont visibles des membres sur la page de la sortie.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          {FIELDS.map(({ key, label, type }) => (
            <div key={key} className="space-y-1">
              <Label htmlFor={`provider-${key}`}>{label}</Label>
              <Input
                id={`provider-${key}`}
                type={type}
                maxLength={key === "name" ? 120 : 200}
                value={values[key]}
                onChange={(e) => setValues({ ...values, [key]: e.target.value })}
              />
            </div>
          ))}
          <div className="space-y-1 sm:col-span-2">
            <Label htmlFor="provider-document">
              Attestation RC pro (PDF ou image, 10 Mo max){provider?.insurance_document_path ? " : remplace le fichier actuel" : ""}
            </Label>
            <Input
              id="provider-document"
              type="file"
              accept="application/pdf,image/jpeg,image/png,image/webp"
              onChange={(e) => setDocument(e.target.files?.[0] ?? null)}
            />
          </div>
        </div>
        {provider && values.name.trim() !== provider.name && (
          <p className="text-sm text-muted-foreground">Les sorties déjà créées gardent l'ancien nom.</p>
        )}
        {error && <p role="alert" className="text-sm font-medium text-destructive">{error}</p>}
        <Button type="button" onClick={save} disabled={!!error || saveProvider.isPending}>
          {saveProvider.isPending ? "Enregistrement..." : "Enregistrer"}
        </Button>
      </DialogContent>
    </Dialog>
  );
};

const Figure = ({ label, value }: { label: string; value: string | number }) => (
  <div>
    <p className="text-xs text-muted-foreground">{label}</p>
    <p className="font-semibold">{value}</p>
  </div>
);

const ProviderCard = ({ provider, stats, onEdit }: { provider: ExternalProvider; stats?: ProviderStats; onEdit: () => void }) => {
  const saveProvider = useSaveProvider();
  const [showRates, setShowRates] = useState(false);
  const badge = INSURANCE_BADGE[insuranceStatus(provider.insurance_expiry)];

  const openDocument = async () => {
    try {
      window.open(await getInsuranceDocumentUrl(provider.insurance_document_path!), "_blank", "noopener");
    } catch {
      toast.error("Impossible d'ouvrir l'attestation");
    }
  };

  return (
    <Card className={provider.is_active ? undefined : "opacity-70"}>
      <CardContent className="space-y-4 p-4">
        <div className="flex flex-wrap items-start gap-3">
          <Avatar className="h-14 w-14">
            <AvatarImage src={provider.photo ?? undefined} alt={`Photo de ${provider.name}`} className="object-cover" />
            <AvatarFallback>{provider.name.charAt(0).toUpperCase()}</AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-semibold text-foreground">{provider.name}</h3>
              <Badge className={badge.className}>{badge.label}</Badge>
              {!provider.is_active && <Badge variant="secondary">Inactif</Badge>}
            </div>
            <p className="break-words text-sm text-muted-foreground">
              {[provider.contact_name, provider.phone, provider.email].filter(Boolean).join(" · ") || "Aucun contact"}
            </p>
            <p className="text-sm text-muted-foreground">
              SIRET : {provider.siret ?? "non renseigné"} · Assureur : {provider.insurance_company ?? "non renseigné"}
              {provider.insurance_expiry && <> · valable jusqu'au {formatDateOnly(provider.insurance_expiry)}</>}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Label htmlFor={`active-${provider.id}`} className="text-sm">Actif</Label>
            <Switch
              id={`active-${provider.id}`}
              checked={provider.is_active}
              disabled={saveProvider.isPending}
              onCheckedChange={(is_active) => saveProvider.mutate({ id: provider.id, values: { is_active } })}
            />
          </div>
        </div>

        {stats && (
          <div className="grid grid-cols-2 gap-3 rounded-md bg-muted/50 p-3 text-sm sm:grid-cols-5">
            <Figure label="Sorties réalisées" value={stats.past} />
            <Figure label="Sorties à venir" value={stats.upcoming} />
            <Figure label="Bateau (réalisées)" value={formatPrice(stats.boatCost)} />
            <Figure label="Participations réglées" value={formatPrice(stats.collected)} />
            <Figure label="Financé par l'association" value={formatPrice(stats.boatCost - stats.collected)} />
          </div>
        )}
        {!!stats?.withoutCost && (
          <p className="text-xs text-muted-foreground">
            {stats.withoutCost} sortie{stats.withoutCost > 1 ? "s" : ""} réalisée{stats.withoutCost > 1 ? "s" : ""} sans tarif de bateau : montants incomplets.
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" className="gap-2" onClick={onEdit}>
            <Pencil className="h-4 w-4" />
            Modifier
          </Button>
          <Button type="button" variant="outline" size="sm" className="gap-2" onClick={() => setShowRates((v) => !v)}>
            <Settings2 className="h-4 w-4" />
            Photo, tarifs et capacité
          </Button>
          {provider.insurance_document_path && (
            <Button type="button" variant="outline" size="sm" className="gap-2" onClick={openDocument}>
              <FileText className="h-4 w-4" />
              Attestation RC pro
            </Button>
          )}
          {provider.website && (
            <Button asChild variant="outline" size="sm" className="gap-2">
              <a href={provider.website} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="h-4 w-4" />
                Site web
              </a>
            </Button>
          )}
        </div>
        {showRates && <ExternalRatesEditor provider={provider} onSaved={() => setShowRates(false)} />}
      </CardContent>
    </Card>
  );
};

/** Administration des prestataires externes : fiche, assurance, tarifs et suivi des sorties confiées. */
const ProviderManager = () => {
  const { data: providers, isLoading, error } = useExternalProviders();
  const { data: stats } = useProviderStats();
  const [editing, setEditing] = useState<ExternalProvider | null | undefined>(undefined);

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 space-y-0 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <CardTitle>Prestataires externes</CardTitle>
          <CardDescription>
            Les administrateurs reçoivent un e-mail 30 jours avant la fin de la RC pro, puis à son expiration. Un prestataire
            inactif n'est plus proposé pour les nouvelles sorties.
          </CardDescription>
        </div>
        <Button type="button" className="shrink-0 gap-2" onClick={() => setEditing(null)}>
          <Plus className="h-4 w-4" />
          Nouveau prestataire
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading && <Loader2 className="mx-auto h-8 w-8 animate-spin text-primary" />}
        {error && <p className="text-destructive">Impossible de charger les prestataires.</p>}
        {providers?.length === 0 && <p className="text-muted-foreground">Aucun prestataire enregistré.</p>}
        {providers?.map((provider) => (
          <ProviderCard
            key={provider.id}
            provider={provider}
            stats={stats && (stats.get(provider.id) ?? { past: 0, upcoming: 0, boatCost: 0, collected: 0, withoutCost: 0 })}
            onEdit={() => setEditing(provider)}
          />
        ))}
      </CardContent>
      {editing !== undefined && (
        <ProviderDialog key={editing?.id ?? "new"} provider={editing} onClose={() => setEditing(undefined)} />
      )}
    </Card>
  );
};

export default ProviderManager;
