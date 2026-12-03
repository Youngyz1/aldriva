import Link from "next/link";
import { getTranslations } from "next-intl/server";

type Props = {
  settingsHref: string;
  importHref: string;
};

export async function PosPlaceholder({ settingsHref, importHref }: Props) {
  const t = await getTranslations("Pos");
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-black">{t("title")}</h1>
        <p className="mt-1 text-sm text-zinc-600">{t("intro")}</p>
      </div>
      <div className="flex flex-wrap gap-3">
        <Link
          href={settingsHref}
          className="inline-flex items-center rounded-xl border border-zinc-200 px-4 py-2 text-sm font-medium text-zinc-800 hover:bg-zinc-50"
        >
          {t("settingsLink")}
        </Link>
        <Link
          href={importHref}
          className="inline-flex items-center rounded-xl bg-orange-700 px-4 py-2 text-sm font-medium text-white hover:bg-orange-800"
        >
          {t("importLink")}
        </Link>
      </div>
    </div>
  );
}
