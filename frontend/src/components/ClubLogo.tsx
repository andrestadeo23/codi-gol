import { useEffect, useState } from 'react';

interface ClubLogoProps {
  logoUrl?: string | null;
  emblem: string;
  clubName: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

export function ClubLogo({
  logoUrl,
  emblem,
  clubName,
  size = 'md',
  className = '',
}: ClubLogoProps) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [logoUrl]);

  const sizeClass =
    size === 'lg'
      ? 'club-emblem club-emblem-lg'
      : size === 'sm'
        ? 'preset-swatch'
        : 'club-emblem';

  if (logoUrl && !imgFailed) {
    return (
      <span
        className={`${sizeClass} club-emblem-has-logo ${className}`.trim()}
        aria-label={`Logo de ${clubName}`}
      >
        <img
          src={logoUrl}
          alt={`Logo de ${clubName}`}
          className="club-emblem-img"
          onError={() => setImgFailed(true)}
        />
      </span>
    );
  }

  return (
    <span className={`${sizeClass} ${className}`.trim()} aria-hidden="true">
      {emblem}
    </span>
  );
}
