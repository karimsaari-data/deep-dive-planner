import { PDFPageWrapper } from "../PDFPageWrapper";
import { formatFullName } from "@/lib/formatName";
import { PDFMember } from "@/hooks/usePDFReportData";

interface PDFPageBureauProps {
  members: PDFMember[];
  pageNumber?: number;
}

const getInitials = (firstName: string, lastName: string): string => {
  return `${firstName.charAt(0)}${lastName.charAt(0)}`.toUpperCase();
};

const getAvatarColor = (name: string): string => {
  const colors = [
    "#1e3a5f", "#2563eb", "#0891b2", "#0d9488",
    "#059669", "#65a30d", "#ca8a04", "#ea580c",
  ];
  const hash = name.split("").reduce((acc, char) => acc + char.charCodeAt(0), 0);
  return colors[hash % colors.length];
};

export const PDFPageBureau = ({ members, pageNumber }: PDFPageBureauProps) => {
  return (
    <PDFPageWrapper pageNumber={pageNumber}>
      <div style={{ height: "100%" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "12px", marginBottom: "32px" }}>
          <span style={{ fontSize: "28px" }}>👑</span>
          <h1
            style={{
              fontSize: "32px",
              fontWeight: "700",
              color: "#1e3a5f",
              margin: 0,
            }}
          >
            Le Bureau
          </h1>
          <span
            style={{
              fontSize: "14px",
              color: "#666666",
              marginLeft: "8px",
            }}
          >
            ({members.length} membres) · composition au {new Date().toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })}
          </span>
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(4, 1fr)",
            gap: "24px",
          }}
        >
          {members.map((member) => (
            <div
              key={member.id}
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                padding: "20px",
                backgroundColor: "#f8fafc",
                borderRadius: "12px",
                border: "1px solid #e2e8f0",
              }}
            >
              {member.avatar_url ? (
                <img
                  src={member.avatar_url}
                  alt={`${member.first_name} ${member.last_name}`}
                  crossOrigin="anonymous"
                  style={{
                    width: "80px",
                    height: "80px",
                    borderRadius: "50%",
                    objectFit: "cover",
                    border: "3px solid #1e3a5f",
                  }}
                />
              ) : (
                <div
                  style={{
                    width: "80px",
                    height: "80px",
                    borderRadius: "50%",
                    backgroundColor: getAvatarColor(member.first_name + member.last_name),
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: "24px",
                    fontWeight: "600",
                    color: "#ffffff",
                    border: "3px solid #1e3a5f",
                  }}
                >
                  {getInitials(member.first_name, member.last_name)}
                </div>
              )}

              <h3
                style={{
                  fontSize: "16px",
                  fontWeight: "600",
                  color: "#1a1a1a",
                  margin: "12px 0 4px 0",
                  textAlign: "center",
                }}
              >
                {formatFullName(member.first_name, member.last_name)}
              </h3>

              <span
                style={{
                  fontSize: "12px",
                  fontWeight: "500",
                  color: "#ffffff",
                  backgroundColor: "#1e3a5f",
                  display: "inline-block",
                  height: "22px",
                  lineHeight: "22px",
                  padding: "0 12px",
                  borderRadius: "11px",
                  whiteSpace: "nowrap",
                }}
              >
                {member.board_label || member.board_role}
              </span>
            </div>
          ))}
        </div>
      </div>
    </PDFPageWrapper>
  );
};
