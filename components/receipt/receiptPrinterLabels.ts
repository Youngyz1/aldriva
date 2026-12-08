import { useTranslations } from "next-intl";

export type ReceiptPrinterLabels = {
  printButton: string;
  printAria: string;
  hintPress: string;
  hintPrinting: string;
  hintTear: string;
  paperAria: string;
  soundOn: string;
  soundOff: string;
  tearButton: string;
  thankYou: string;
  launcherButton: string;
  dockTitle: string;
  close: string;
  downloading: string;
  downloadFailed: string;
};

export function useReceiptPrinterLabels(): ReceiptPrinterLabels {
  const t = useTranslations("Receipt");
  return {
    printButton: t("printButton"),
    printAria: t("printAria"),
    hintPress: t("hintPress"),
    hintPrinting: t("hintPrinting"),
    hintTear: t("hintTear"),
    paperAria: t("paperAria"),
    soundOn: t("soundOn"),
    soundOff: t("soundOff"),
    tearButton: t("tearButton"),
    thankYou: t("thankYou"),
    launcherButton: t("launcherButton"),
    dockTitle: t("dockTitle"),
    close: t("close"),
    downloading: t("downloading"),
    downloadFailed: t("downloadFailed"),
  };
}
