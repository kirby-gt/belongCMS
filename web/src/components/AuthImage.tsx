import { useEffect, useState, type CSSProperties } from "react";
import { fetchProtectedImageUrl } from "../api";

interface AuthImageProps {
  src: string;
  alt: string;
  className?: string;
  style?: CSSProperties;
  fallback?: React.ReactNode;
}

export default function AuthImage({ src, alt, className, style, fallback = null }: AuthImageProps) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let created: string | null = null;
    setObjectUrl(null);
    setFailed(false);

    fetchProtectedImageUrl(src)
      .then((url) => {
        if (!active) {
          URL.revokeObjectURL(url);
          return;
        }
        created = url;
        setObjectUrl(url);
      })
      .catch(() => {
        if (active) setFailed(true);
      });

    return () => {
      active = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [src]);

  if (failed || !objectUrl) return <>{fallback}</>;
  return <img src={objectUrl} alt={alt} className={className} style={style} />;
}
