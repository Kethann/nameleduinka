import { useId } from 'react';

// Static contour sculpture: no WebGL context, texture download or animation loop.
const contours = Array.from({ length: 84 }, (_, band) => {
  const v = band / 84 * Math.PI * 2;
  const points = Array.from({ length: 161 }, (_, step) => {
    const u = step / 160 * Math.PI * 2;
    const radius = 76 + 29 * Math.cos(v) + 13 * Math.sin(3 * u + v);
    const x = radius * Math.cos(u);
    const y = radius * Math.sin(u);
    const z = 30 * Math.sin(v) + 18 * Math.cos(3 * u + 2 * v);
    const tilted = y * .76 - z * .65;
    return `${(160 + x * .94 - tilted * .34).toFixed(2)},${(160 + x * .34 + tilted * .94).toFixed(2)}`;
  });
  return { path: `M${points.join('L')}Z`, opacity: .44 + .5 * (1 + Math.sin(v)) / 2 };
});

export function WelcomeArtwork() {
  const id = useId().replace(/:/g, '');
  return <svg className="lpv-welcome-sculpture" viewBox="0 0 320 320" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id={`${id}-color`} x1="70" y1="55" x2="235" y2="257" gradientUnits="userSpaceOnUse">
        <stop stopColor="#ffd578" /><stop offset=".24" stopColor="#ff705c" />
        <stop offset=".49" stopColor="#d84bca" /><stop offset=".7" stopColor="#7256f0" />
        <stop offset=".86" stopColor="#48bfdb" /><stop offset="1" stopColor="#f09677" />
      </linearGradient>
      <radialGradient id={`${id}-shade`}><stop stopColor="#090713" stopOpacity=".82" /><stop offset=".5" stopColor="#0b0713" stopOpacity=".28" /><stop offset="1" stopColor="#0b0713" stopOpacity="0" /></radialGradient>
    </defs>
    <circle cx="160" cy="160" r="145" stroke="#ffffff" strokeOpacity=".08" />
    <circle cx="160" cy="160" r="145" stroke="#f9eee4" strokeWidth="3" strokeLinecap="round" strokeDasharray="128 784" transform="rotate(-80 160 160)" />
    {contours.map((line, i) => <path key={i} d={line.path} stroke={`url(#${id}-color)`} strokeWidth=".95" opacity={line.opacity} />)}
    <ellipse cx="154" cy="155" rx="70" ry="57" fill={`url(#${id}-shade)`} />
  </svg>;
}
