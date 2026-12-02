"use client";
import QRCode from "qrcode";
import { useEffect, useState } from "react";

export function QrImage({ url, size = 180, label }: { url: string; size?: number; label: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    QRCode.toDataURL(url, { margin: 1, width: size * 2, color: { dark: "#2a1a0f", light: "#ffffff" }, errorCorrectionLevel: "M" }).then(setSrc, () => setSrc(null));
  }, [url, size]);
  return src ? <img src={src} width={size} height={size} alt={label} className="rounded-lg" /> : <div style={{ width: size, height: size }} className="animate-pulse rounded-lg bg-stone-200" />;
}
