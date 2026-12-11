import { getTranslations } from "next-intl/server";

/**
 * Shown when the report functions are missing because migration 324 has not
 * been applied yet. PGRST202/42883 are mapped to this message instead of a 404,
 * so an operator can tell a missing migration from missing permissions.
 */
export async function PosReportsMigrationNotice() {
  const t = await getTranslations("PosReports");
  const te = await getTranslations("PosErrors");

  return (
    <div className="space-y-3">
      <h1 className="text-xl font-black">{t("title")}</h1>
      <p className="text-sm text-red-600" role="alert">
        {te("pos_reports_migration_missing")}
      </p>
    </div>
  );
}
