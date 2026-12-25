import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAuth } from "@/contexts/AuthContext";
import { getFishLevel } from "@/hooks/useTrombinoscope";
import { fetchYearOutingsCount } from "@/lib/outingsCount";

const isSeen = (key: string) => {
  try {
    return localStorage.getItem(key) !== null;
  } catch {
    return true; // sans mémorisation possible, ne pas l'afficher à chaque page
  }
};

/**
 * Vœux et remise à zéro des compteurs : affiché en janvier, une fois par membre et par appareil.
 * Aperçu à tout moment avec « /?apercu=nouvelle-annee ».
 */
const NewYearDialog = () => {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const [closed, setClosed] = useState(false);

  const now = new Date();
  const preview = params.get("apercu") === "nouvelle-annee";
  const isJanuary = now.getMonth() === 0;
  const year = isJanuary ? now.getFullYear() : now.getFullYear() + 1;
  const storageKey = `new-year-seen:${user?.id}:${year}`;
  const show = !!user && !closed && (preview || (isJanuary && !isSeen(storageKey)));

  // En cas d'erreur, les vœux s'affichent sans le bilan personnel
  const { data: lastYear, isFetched } = useQuery({
    queryKey: ["year-outings-count", user?.id, year - 1],
    queryFn: () => fetchYearOutingsCount(user!, year - 1),
    enabled: show,
    retry: false,
  });

  if (!show || !isFetched) return null;

  const close = () => {
    setClosed(true);
    if (preview) {
      params.delete("apercu");
      setParams(params, { replace: true });
      return;
    }
    try {
      localStorage.setItem(storageKey, "1");
    } catch {
      /* localStorage indisponible */
    }
  };

  const fish = lastYear?.total ? getFishLevel(lastYear.total) : null;

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="max-h-[90vh] max-w-md overflow-y-auto">
        <DialogHeader>
          <p aria-hidden className="text-center text-5xl">🎉</p>
          <DialogTitle className="text-center text-2xl">Excellente année {year} !</DialogTitle>
          <DialogDescription className="text-center text-base">
            Toute l'équipe de Team Oxygen vous souhaite une très belle année et de belles plongées.
          </DialogDescription>
        </DialogHeader>
        {fish && (
          <div className={`rounded-lg p-4 text-center ${fish.bg}`}>
            <p className="text-sm text-slate-600">Votre année {year - 1}</p>
            <p className={`text-xl font-bold ${fish.label}`}>
              {lastYear!.total} sortie{lastYear!.total > 1 ? "s" : ""} · {fish.name} <span aria-hidden>{fish.emoji}</span>
            </p>
          </div>
        )}
        <div className="space-y-2 text-sm">
          <p>
            <strong>Les compteurs repartent à zéro.</strong> Votre nombre de sorties et votre niveau sont calculés par année
            civile : tout le monde recommence au même point.
          </p>
          <p>
            Vos réservations, vos souvenirs et les archives {year - 1} sont conservés.
          </p>
        </div>
        <DialogFooter className="sm:justify-center">
          <Button variant="ocean" onClick={close}>C'est parti pour {year} !</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default NewYearDialog;
