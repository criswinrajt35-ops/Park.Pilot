import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, Download } from 'lucide-react';
import { ParkingBooking } from '../shared/types';

interface QrCodeDisplayProps {
  booking: ParkingBooking;
  compact?: boolean;
}

export const QrCodeDisplay: React.FC<QrCodeDisplayProps> = ({ booking, compact = false }) => {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(booking.qrPayload, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: compact ? 180 : 240,
      color: {
        dark: '#0f172a',
        light: '#ffffff'
      }
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [booking.qrPayload, compact]);

  function handleDownloadQr(): void {
    if (!qrDataUrl) return;
    const link = document.createElement('a');
    link.href = qrDataUrl;
    link.download = `park-pilot-${booking.bookingCode}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  async function handleCopyToken(): Promise<void> {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(booking.qrPayload);
      } else {
        const el = document.createElement('textarea');
        el.value = booking.qrPayload;
        el.setAttribute('readonly', '');
        el.className = 'sr-only';
        document.body.appendChild(el);
        el.select();
        document.execCommand('copy');
        document.body.removeChild(el);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard fallback ignored
    }
  }

  return (
    <div className="flex flex-col items-center">
      <div className="rounded-lg border border-slate-200 bg-white p-3">
        {qrDataUrl ? (
          <img
            src={qrDataUrl}
            alt={`Parking entry QR code for ${booking.bookingCode}`}
            className={compact ? 'h-40 w-40 block' : 'h-48 w-48 block'}
          />
        ) : (
          <div
            className={`${
              compact ? 'h-40 w-40' : 'h-48 w-48'
            } flex items-center justify-center bg-slate-100 text-xs text-slate-500`}
          >
            Generating QR...
          </div>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
        <button
          type="button"
          onClick={handleDownloadQr}
          disabled={!qrDataUrl}
          className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors"
        >
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          Download QR PNG
        </button>

        <button
          type="button"
          onClick={() => void handleCopyToken()}
          className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
        >
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
              Copied Token
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              Copy QR Token
            </>
          )}
        </button>
      </div>
    </div>
  );
};
