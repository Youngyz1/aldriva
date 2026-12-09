export async function downloadReceiptPdf(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { credentials: "same-origin" });
    if (!res.ok) return false;
    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objectUrl;
    const disposition = res.headers.get("Content-Disposition");
    let filename = "receipt.pdf";
    if (disposition) {
      const match = disposition.match(/filename\s*=\s*"?([^";]+)"?/i);
      if (match && match[1]) {
        filename = match[1];
      }
    }
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(objectUrl);
    return true;
  } catch {
    return false;
  }
}
