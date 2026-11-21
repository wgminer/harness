import { useMemo } from "react";
import type { LucideIcon } from "lucide-react";
import { buildGridIcon } from "./gridIconGeometry";
import type { GridIconName } from "./gridIconGlyphs";
import type { GridIconStyle } from "./gridIconStyle";
import { useIconStudio } from "./iconStudioStore";
import "./gridIcon.css";

interface GridIconProps {
  name: GridIconName;
  size?: number;
  /** Defaults to the studio's current style. */
  style?: GridIconStyle;
  className?: string;
}

/** One grid icon. Ink is currentColor; accent parts use --grid-icon-accent. */
export function GridIcon({ name, size = 16, style, className }: GridIconProps) {
  const studio = useIconStudio();
  const resolved = style ?? studio.style;
  const icon = useMemo(() => buildGridIcon(name, resolved), [name, resolved]);
  const join = resolved.caps === "round" ? "round" : "miter";
  return (
    <svg
      className={`grid-icon${className ? ` ${className}` : ""}`}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      overflow="visible"
      fill="none"
      stroke="currentColor"
      strokeWidth={icon.strokeWidth}
      strokeLinecap={resolved.caps}
      strokeLinejoin={join}
      aria-hidden
      focusable={false}
    >
      {icon.paths.map((p, i) => (
        <path
          key={`p${i}`}
          d={p.d}
          stroke="currentColor"
          className={p.accent ? "grid-icon__accent" : undefined}
          fill={p.fill ? "currentColor" : "none"}
          fillOpacity={p.fill || undefined}
        />
      ))}
      {icon.dots.map((d, i) => (
        <circle
          key={`d${i}`}
          cx={d.cx}
          cy={d.cy}
          r={d.r}
          stroke="none"
          fill="currentColor"
          className={d.accent ? "grid-icon__accent" : undefined}
        />
      ))}
      {icon.cells.map((c, i) => (
        <rect
          key={`c${i}`}
          x={c.x}
          y={c.y}
          width={c.size}
          height={c.size}
          rx={c.rx}
          stroke="none"
          fill="currentColor"
          opacity={c.opacity < 1 ? c.opacity : undefined}
          className={c.accent ? "grid-icon__accent" : undefined}
        />
      ))}
    </svg>
  );
}

interface AppIconProps {
  name: GridIconName;
  /** The lucide icon this spot uses today. */
  fallback: LucideIcon;
  size?: number;
  strokeWidth?: number;
}

/** Draws the lucide fallback until the studio's "Use in app" is on, then the grid icon. */
export function AppIcon({ name, fallback: Fallback, size = 16, strokeWidth }: AppIconProps) {
  const { useInApp } = useIconStudio();
  if (useInApp) return <GridIcon name={name} size={size} />;
  return <Fallback size={size} strokeWidth={strokeWidth} aria-hidden />;
}
