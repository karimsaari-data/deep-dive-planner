// Libellés féminins des rôles du bureau. La valeur stockée en base reste la
// forme masculine (tri, import CSV, listes admin) : seul l'affichage change.
const FEMININE_LABELS: Record<string, string> = {
  "Président": "Présidente",
  "Vice-Président": "Vice-Présidente",
  "Trésorier": "Trésorière",
  "Trésorier Adjoint": "Trésorière Adjointe",
  "Secrétaire Adjoint": "Secrétaire Adjointe",
};

export const formatBoardRole = (role: string | null | undefined, isFemale: boolean): string => {
  if (!role) return "";
  return (isFemale && FEMININE_LABELS[role]) || role;
};
