/**
 * The app's icon set: Phosphor, light weight. Export names follow the lucide
 * names call sites already used, so call sites import from here and never from
 * Phosphor directly. Several names share one glyph (Pencil and PencilLine, the
 * two loaders, and so on).
 */
import type { ComponentType, SVGProps } from "react";
import {
  AppWindow as PhAppWindow,
  ArrowClockwise,
  ArrowCounterClockwise,
  ArrowLeft as PhArrowLeft,
  ArrowLineDown,
  ArrowLineUp,
  ArrowRight as PhArrowRight,
  ArrowSquareDownLeft,
  ArrowSquareOut,
  ArrowUUpLeft,
  ArrowUp as PhArrowUp,
  ArrowsIn,
  ArrowsLeftRight,
  Books as PhBooks,
  Briefcase as PhBriefcase,
  CaretDown,
  CaretLeft,
  CaretRight,
  CaretUp,
  ChatCircle,
  Check as PhCheck,
  CheckCircle,
  CheckSquare,
  Circle as PhCircle,
  CircleNotch,
  Cloud as PhCloud,
  Copy as PhCopy,
  Cube as PhCube,
  DeviceMobile,
  DotsThreeVertical,
  DownloadSimple,
  Eye as PhEye,
  EyeSlash,
  FileAudio as PhFileAudio,
  FileCode as PhFileCode,
  FilePlus,
  FileText as PhFileText,
  Fire,
  FolderOpen as PhFolderOpen,
  FolderSimple,
  GearSix,
  GoogleLogo as PhGoogleLogo,
  GitBranch as PhGitBranch,
  Hash as PhHash,
  Image as PhImage,
  Key,
  Keyboard as PhKeyboard,
  Laptop as PhLaptop,
  MagnifyingGlass,
  Microphone,
  Note,
  NotePencil,
  Notebook,
  OpenAiLogo as PhOpenAiLogo,
  Paperclip as PhPaperclip,
  PencilLine as PhPencilLine,
  PencilSimple,
  Play as PhPlay,
  Plus as PhPlus,
  PlusMinus as PhPlusMinus,
  Printer as PhPrinter,
  PushPin,
  SidebarSimple,
  SlidersHorizontal as PhSlidersHorizontal,
  Sparkle,
  Square as PhSquare,
  Star as PhStar,
  TextAa,
  Trash,
  TreeStructure,
  WarningCircle,
  Wrench as PhWrench,
  X as PhX,
  type Icon as PhosphorIcon,
} from "@phosphor-icons/react";

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, "ref"> {
  size?: number | string;
  /**
   * Accepted so call sites written for lucide keep compiling; ignored. Weight
   * comes from the set so every icon stays one weight.
   */
  strokeWidth?: number | string;
}

export type IconComponent = ComponentType<IconProps>;

const WEIGHT = "light";

/** Wraps a Phosphor glyph with the app's defaults: light weight, 16px, decorative. */
function icon(Glyph: PhosphorIcon): IconComponent {
  const Wrapped = ({ size = 16, strokeWidth: _strokeWidth, className, ...rest }: IconProps) => (
    <Glyph
      aria-hidden
      focusable={false}
      {...rest}
      className={`app-icon${className ? ` ${className}` : ""}`}
      size={size}
      weight={WEIGHT}
    />
  );
  Wrapped.displayName = `Icon(${Glyph.displayName ?? "Phosphor"})`;
  return Wrapped;
}

/** Claude's burst. Phosphor has no glyph for it, so this one is drawn to its light weight. */
export const ClaudeLogo: IconComponent = ({ size = 16, strokeWidth: _strokeWidth, className, ...rest }) => (
  <svg
    viewBox="0 0 256 256"
    fill="none"
    stroke="currentColor"
    strokeWidth={12}
    strokeLinecap="round"
    aria-hidden
    focusable={false}
    {...rest}
    className={`app-icon${className ? ` ${className}` : ""}`}
    width={size}
    height={size}
  >
    <path d="M128 108L128 32M139 111L175 53M146 119L215 84M148 129L218 134M144 140L206 184M136 146L163 207M126 148L116 223M116 144L73 199M109 135L36 162M108 124L42 110M114 114L63 60" />
  </svg>
);

export const AppWindow = icon(PhAppWindow);
export const ArrowDownToLine = icon(ArrowLineDown);
export const ArrowLeft = icon(PhArrowLeft);
export const ArrowRight = icon(PhArrowRight);
export const ArrowRightLeft = icon(ArrowsLeftRight);
export const ArrowUp = icon(PhArrowUp);
export const ArrowUpToLine = icon(ArrowLineUp);
export const Books = icon(PhBooks);
export const Briefcase = icon(PhBriefcase);
export const Check = icon(PhCheck);
export const ChevronDown = icon(CaretDown);
export const ChevronLeft = icon(CaretLeft);
export const ChevronRight = icon(CaretRight);
export const ChevronUp = icon(CaretUp);
export const Circle = icon(PhCircle);
export const CircleAlert = icon(WarningCircle);
export const CircleCheck = icon(CheckCircle);
export const ClipboardCopy = icon(PhCopy);
export const Cloud = icon(PhCloud);
export const Copy = icon(PhCopy);
export const Cube = icon(PhCube);
export const Download = icon(DownloadSimple);
export const ExternalLink = icon(ArrowSquareOut);
export const Eye = icon(PhEye);
export const EyeOff = icon(EyeSlash);
export const FileAudio = icon(PhFileAudio);
export const FileCode = icon(PhFileCode);
export const FilePlus2 = icon(FilePlus);
export const FileText = icon(PhFileText);
export const Flame = icon(Fire);
export const FolderCode = icon(FolderSimple);
export const FolderOpen = icon(PhFolderOpen);
export const GitBranch = icon(PhGitBranch);
export const GoogleLogo = icon(PhGoogleLogo);
export const Hash = icon(PhHash);
export const Image = icon(PhImage);
export const KeyRound = icon(Key);
export const Keyboard = icon(PhKeyboard);
export const Laptop = icon(PhLaptop);
export const ListTree = icon(TreeStructure);
export const Loader2 = icon(CircleNotch);
export const LoaderCircle = icon(CircleNotch);
export const MessageCircle = icon(ChatCircle);
export const Mic = icon(Microphone);
export const Minimize2 = icon(ArrowsIn);
export const MoreVertical = icon(DotsThreeVertical);
export const PanelLeft = icon(SidebarSimple);
export const OpenAiLogo = icon(PhOpenAiLogo);
export const Paperclip = icon(PhPaperclip);
export const PenLine = icon(PhPencilLine);
export const NotebookText = icon(Notebook);
export const Pencil = icon(PencilSimple);
export const PencilLine = icon(PhPencilLine);
export const Pin = icon(PushPin);
export const Play = icon(PhPlay);
export const Plus = icon(PhPlus);
export const PlusMinus = icon(PhPlusMinus);
export const Printer = icon(PhPrinter);
export const RefreshCw = icon(ArrowClockwise);
export const RotateCcw = icon(ArrowCounterClockwise);
export const RotateCw = icon(ArrowClockwise);
export const Search = icon(MagnifyingGlass);
export const Settings2 = icon(GearSix);
export const SlidersHorizontal = icon(PhSlidersHorizontal);
export const Smartphone = icon(DeviceMobile);
export const Sparkles = icon(Sparkle);
export const SpellCheck = icon(TextAa);
export const Square = icon(PhSquare);
export const SquareArrowDownLeft = icon(ArrowSquareDownLeft);
export const SquareArrowOutUpRight = icon(ArrowSquareOut);
export const SquareCheck = icon(CheckSquare);
export const SquarePen = icon(NotePencil);
export const Star = icon(PhStar);
export const StickyNote = icon(Note);
export const Trash2 = icon(Trash);
export const Undo = icon(ArrowUUpLeft);
export const Wrench = icon(PhWrench);
export const X = icon(PhX);
