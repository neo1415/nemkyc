import React, { useMemo } from 'react';
import { encode } from 'uqr';
import { BRAND } from '@/theme/brand';

/**
 * Draws a QR code as one SVG path, generated in the browser: the set-up secret never leaves the
 * page (no third-party QR image service).
 */
const QrCode: React.FC<{ value: string; label: string; size?: number }> = ({ value, label, size = 192 }) => {
  const { path, modules } = useMemo(() => {
    const { data } = encode(value, { ecc: 'M', border: 2 });
    let d = '';
    data.forEach((row, y) => row.forEach((dark, x) => {
      if (dark) d += `M${x} ${y}h1v1h-1z`;
    }));
    return { path: d, modules: data.length };
  }, [value]);

  return (
    <svg
      role="img"
      aria-label={label}
      width={size}
      height={size}
      viewBox={`0 0 ${modules} ${modules}`}
      shapeRendering="crispEdges"
      className="bg-white"
    >
      <path d={path} fill={BRAND.foreground} />
    </svg>
  );
};

export default QrCode;
