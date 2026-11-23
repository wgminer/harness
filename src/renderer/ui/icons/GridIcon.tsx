import { useMemo, type ComponentType, type SVGProps } from "react";
import { buildGridIcon, dotsPathData } from "./gridIconGeometry";
import type { GridIconName } from "./gridIconGlyphs";
import type { GridIconStyle } from "./gridIconStyle";
import { useIconStudio } from "./iconStudioStore";
import "./gridIcon.css";

export interface GridIconProps extends Omit<SVGProps<SVGSVGElement>, "name" | "style" | "ref"> {
  size?: number | string;
  /**
   * Accepted so call sites written for lucide keep compiling; ignored. Weight
   * comes from the icon style so the whole set stays one weight.
   */
  strokeWidth?: number | string;
}

/** One grid icon. Ink is currentColor. */
export function GridIcon({
  name,
  size = 16,
  iconStyle,
  className,
  strokeWidth: _strokeWidth,
  ...rest
}: GridIconProps & { name: GridIconName; iconStyle?: GridIconStyle }) {
  const studio = useIconStudio();
  const resolved = iconStyle ?? studio.style;
  const icon = useMemo(() => buildGridIcon(name, resolved), [name, resolved]);
  return (
    <svg
      aria-hidden
      focusable={false}
      {...rest}
      className={`grid-icon${className ? ` ${className}` : ""}`}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={icon.strokeWidth}
      strokeLinecap={resolved.caps}
      strokeLinejoin={resolved.caps === "round" ? "round" : "miter"}
    >
      {/* One stroked path, so crossings paint once and translucent colors don't darken at the joints. */}
      {icon.paths.length ? <path d={icon.paths.join("")} /> : null}
      {icon.dots.length ? <path d={dotsPathData(icon.dots)} stroke="none" fill="currentColor" /> : null}
    </svg>
  );
}

export type GridIconComponent = ComponentType<GridIconProps>;

/** A named icon component with the same call shape as a lucide icon. */
export function gridIcon(name: GridIconName): GridIconComponent {
  const Icon = (props: GridIconProps) => <GridIcon name={name} {...props} />;
  Icon.displayName = `GridIcon(${name})`;
  return Icon;
}
