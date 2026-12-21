import { memo } from 'react';

// The horizon and both halves of the ring share a tilt, so the sphere occludes the far edge.
export const Planet = memo(function Planet() {
  const dots = Array.from({ length: 175 }, (_, i) => {
    const x = 300 + Math.sin(i * 127.37) * ((i * 71) % 298),
      y = 88 + Math.cos(i * 176.21) * ((i * 47) % 87);
    return <circle key={i} cx={x} cy={y} r={i % 9 === 0 ? 1.1 : 0.62} opacity={((i % 8) + 2) / 11} />;
  });
  return (
    <svg className="planet" aria-hidden="true" viewBox="0 0 600 180" stroke="none">
      <defs>
        <radialGradient id="space-rock" cx=".27" cy=".12" r=".9">
          <stop offset="0" stopColor="#dcfff7" />
          <stop offset=".24" stopColor="currentColor" />
          <stop offset=".65" stopColor="#185355" />
          <stop offset=".84" stopColor="#0a1d25" />
          <stop offset="1" stopColor="#0b101c" />
        </radialGradient>
        <linearGradient id="ring-light">
          <stop stopColor="currentColor" />
          <stop offset=".43" stopColor="#e1fffa" />
          <stop offset="1" stopColor="currentColor" />
        </linearGradient>
        <clipPath id="globe">
          <circle r="56" />
        </clipPath>
      </defs>
      <g fill="currentColor" stroke="none" className="stardust">
        {dots}
      </g>
      <g transform="translate(300 90) rotate(-19)">
        {[100, 113, 139, 183, 232].map((w, i) => (
          <ellipse
            key={w}
            rx={w}
            ry={w * 0.173}
            opacity={[0.75, 0.42, 0.4, 0.3, 0.15][i]}
            strokeWidth={i ? 0.7 : 1.3}
          />
        ))}
        <circle r="56" fill="url(#space-rock)" strokeWidth=".85" />
        <g clipPath="url(#globe)" strokeWidth=".8" fill="none">
          {Array.from({ length: 55 }, (_, i) => (
            <ellipse
              rx="64"
              ry="13"
              cy={i * 2.2 - 62}
              key={i}
              opacity={0.04 + 0.1 * Math.abs(Math.sin(i))}
              stroke={i % 2 ? '#eaffff' : '#04111b'}
            />
          ))}
        </g>
        {[95, 98, 100, 103, 107, 113, 117, 139, 183, 232].map((w, i) => (
          <path
            key={w}
            d={'M-' + w + ' 0 a ' + w + ' ' + w * 0.173 + ' 0 0 0 ' + 2 * w + ' 0'}
            stroke="url(#ring-light)"
            strokeWidth={i === 2 ? 2.6 : 0.84}
            opacity={i > 5 ? 0.34 : i === 2 ? 1 : 0.62}
          />
        ))}
        <g fill="currentColor" stroke="none">
          <circle r="4.2" cx="-157" cy="16.3" />
          <circle r="2.1" cx="-117" cy="-13" />
          <circle r="3" cx="128" cy="9.5" />
          <circle r="1.7" cx="193" cy="22" />
        </g>
      </g>
      <path
        d="M408 85L410 93 417 95 410 97 408 104 406 97 399 95 406 93Z M196 44L197 49 202 50 197 51 196 56 195 51 190 50 195 49Z"
        fill="currentColor"
        stroke="none"
      />
    </svg>
  );
});
