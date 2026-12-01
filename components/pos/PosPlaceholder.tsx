import { getTranslations } from "next-intl/server";

export async function PosPlaceholder() {
  const t = await getTranslations("Pos");
  return (
    <div className="space-y-6">
      <h1 className="text-xl font-black">{t("title")}</h1>
      <p className="text-sm text-zinc-600">{t("intro")}</p>
    </div>
  );
}
