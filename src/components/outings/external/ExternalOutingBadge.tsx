import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const ExternalOutingBadge = ({ className }: { className?: string }) => (
  <Badge className={cn("bg-orange-600 text-white text-xs hover:bg-orange-600", className)}>PRESTATAIRE EXTERNE</Badge>
);

export default ExternalOutingBadge;
