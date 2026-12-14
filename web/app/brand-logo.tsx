import Image from "next/image";

export function BrandLogo({
  size = 32,
  variant = "auto",
  className = "",
}: {
  size?: number;
  variant?: "auto" | "light" | "dark";
  className?: string;
}) {
  if (variant === "dark") {
    return (
      <Image
        src="/marketstudio-cat-white.png"
        alt="MarketStudio"
        width={size}
        height={size}
        className={`object-contain shrink-0 ${className}`}
        priority
      />
    );
  }

  if (variant === "light") {
    return (
      <Image
        src="/marketstudio-cat-black.png"
        alt="MarketStudio"
        width={size}
        height={size}
        className={`object-contain shrink-0 ${className}`}
        priority
      />
    );
  }

  return (
    <>
      <Image
        src="/marketstudio-cat-black.png"
        alt="MarketStudio"
        width={size}
        height={size}
        className={`lp-logo-light object-contain shrink-0 ${className}`}
        priority
      />
      <Image
        src="/marketstudio-cat-white.png"
        alt="MarketStudio"
        width={size}
        height={size}
        className={`lp-logo-dark object-contain shrink-0 ${className}`}
        priority
      />
    </>
  );
}
