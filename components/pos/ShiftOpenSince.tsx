"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";

type Props = {
  iso: string;
};

export function ShiftOpenSince({ iso }: Props) {
  const t = useTranslations("Pos");
  const locale = useLocale();
  const [text, setText] = useState<string | null>(null);

  useEffect(() => {
    try {
      setText(new Date(iso).toLocaleString(locale));
    } catch {
      setText(iso);
    }
  }, [iso, locale]);

  return <p>{t("shiftOpenSince", { time: text ?? "…" })}</p>;
}

