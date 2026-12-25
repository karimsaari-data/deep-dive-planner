import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { Loader2 } from "lucide-react";
import Layout from "@/components/layout/Layout";
import LocationManager from "@/components/admin/LocationManager";
import MemberManager from "@/components/admin/MemberManager";
import ClubMembersDirectory from "@/components/admin/ClubMembersDirectory";
import MembershipHistory from "@/components/admin/MembershipHistory";
import EquipmentCatalogManager from "@/components/admin/EquipmentCatalogManager";
import ProviderManager from "@/components/admin/ProviderManager";
import FleetManager from "@/components/admin/FleetManager";
import StatsContent from "@/components/admin/StatsContent";
import AGReportTab from "@/components/admin/AGReportTab";
import ApneaLevelsManager from "@/components/admin/ApneaLevelsManager";
import SondagesAdmin from "@/components/sondages/SondagesAdmin";
import RelanceManager from "@/components/admin/RelanceManager";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useUserRole } from "@/hooks/useUserRole";
import { useAuth } from "@/contexts/AuthContext";

const Admin = () => {
  const navigate = useNavigate();
  const { user, loading: authLoading } = useAuth();
  const { isAdmin, loading: roleLoading } = useUserRole();

  useEffect(() => {
    if (!authLoading && !roleLoading) {
      if (!user) {
        navigate("/auth");
      } else if (!isAdmin) {
        navigate("/");
      }
    }
  }, [user, isAdmin, authLoading, roleLoading, navigate]);

  if (authLoading || roleLoading) {
    return (
      <Layout>
        <div className="flex min-h-[50vh] items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      </Layout>
    );
  }

  if (!isAdmin) {
    return null;
  }

  return (
    <Layout>
      <section className="py-12">
        <div className="container mx-auto px-4">
          <div className="mb-8">
            <h1 className="text-3xl font-bold text-foreground">Administration</h1>
            <p className="text-muted-foreground">
              Gérez les lieux, le catalogue, les membres et les statistiques
            </p>
          </div>

          <Tabs defaultValue="locations" className="space-y-6">
            <TabsList className="flex-wrap h-auto gap-1">
              <TabsTrigger value="locations">Lieux</TabsTrigger>
              <TabsTrigger value="fleet">Flotte</TabsTrigger>
              <TabsTrigger value="providers">Prestataires</TabsTrigger>
              <TabsTrigger value="catalog">Catalogue Matériel</TabsTrigger>
              <TabsTrigger value="directory">Fichier Adhérents</TabsTrigger>
              <TabsTrigger value="history">Historique</TabsTrigger>
              <TabsTrigger value="apnea-levels">Niveaux Apnée</TabsTrigger>
              <TabsTrigger value="accounts">Comptes App</TabsTrigger>
              <TabsTrigger value="sondages">Sondages</TabsTrigger>
              <TabsTrigger value="relances">Relances</TabsTrigger>
              <TabsTrigger value="stats">Statistiques</TabsTrigger>
              <TabsTrigger value="ag-report">Rapport AG</TabsTrigger>
            </TabsList>

            <TabsContent value="locations">
              <LocationManager />
            </TabsContent>

            <TabsContent value="fleet">
              <FleetManager />
            </TabsContent>

            <TabsContent value="providers">
              <ProviderManager />
            </TabsContent>

            <TabsContent value="catalog">
              <EquipmentCatalogManager />
            </TabsContent>

            <TabsContent value="directory">
              <ClubMembersDirectory />
            </TabsContent>

            <TabsContent value="history">
              <MembershipHistory />
            </TabsContent>

            <TabsContent value="apnea-levels">
              <ApneaLevelsManager />
            </TabsContent>

            <TabsContent value="accounts">
              <MemberManager />
            </TabsContent>

            <TabsContent value="sondages">
              <SondagesAdmin />
            </TabsContent>

            <TabsContent value="relances">
              <RelanceManager />
            </TabsContent>

            <TabsContent value="stats">
              <StatsContent isAdmin={isAdmin} />
            </TabsContent>

            <TabsContent value="ag-report">
              <AGReportTab />
            </TabsContent>
          </Tabs>
        </div>
      </section>
    </Layout>
  );
};

export default Admin;
