/**
 * Pack panel tab icon resolution (#150).
 *
 * A pack declares an optional `icon` on its `components.ui` manifest entries
 * (kebab-case lucide icon name, e.g. "globe" or "hard-drive"). The inspector
 * uses the resolved lucide component for the tab in both the expanded tab bar
 * and the collapsed rail. Values from the manifest are untrusted pack data:
 * anything absent, malformed or not resolvable to a known icon falls back to
 * the built-in puzzle glyph — unknown values never break rendering.
 *
 * The descriptor set is curated with individually imported icons (so the
 * lucide icon graph tree-shakes; a namespace import would pull every icon
 * into the app bundle). Names from the #127 machine-icon catalog are
 * first-class, plus a handful of common panel-suitable lucide names.
 */
import type { Component } from "vue";
import { Puzzle } from "@lucide/vue";
import {
  Bell,
  Bookmark,
  BookOpen,
  Bug,
  Calendar,
  Camera,
  Clock,
  Cog,
  Code,
  Download,
  Eye,
  Flame,
  GitBranch,
  Heart,
  Home,
  Image,
  Info,
  Key,
  Layers,
  Link,
  Lock,
  Map,
  MessageSquare,
  Mic,
  Music,
  Pencil,
  Play,
  Rocket,
  Rss,
  Search,
  Send,
  Settings,
  Sliders,
  Sparkles,
  Star,
  Tag,
  Timer,
  Trash2,
  Upload,
  Users,
  Video,
  Workflow,
  Zap,
} from "@lucide/vue";
import { DEVICE_ICON_COMPONENTS } from "./deviceIcons";

/** Descriptor name → lucide component, for every known panel tab descriptor. */
export const PANEL_ICON_COMPONENTS: Record<string, Component> = {
  ...DEVICE_ICON_COMPONENTS,
  bell: Bell,
  bookmark: Bookmark,
  book: BookOpen,
  bug: Bug,
  calendar: Calendar,
  camera: Camera,
  chat: MessageSquare,
  clock: Clock,
  code: Code,
  cog: Cog,
  download: Download,
  eye: Eye,
  flame: Flame,
  "git-branch": GitBranch,
  heart: Heart,
  home: Home,
  image: Image,
  info: Info,
  key: Key,
  layers: Layers,
  link: Link,
  lock: Lock,
  map: Map,
  mic: Mic,
  music: Music,
  pencil: Pencil,
  play: Play,
  rocket: Rocket,
  rss: Rss,
  search: Search,
  send: Send,
  settings: Settings,
  sliders: Sliders,
  sparkles: Sparkles,
  star: Star,
  tag: Tag,
  timer: Timer,
  trash: Trash2,
  upload: Upload,
  users: Users,
  video: Video,
  workflow: Workflow,
  zap: Zap,
};

/** Component for a descriptor; the puzzle glyph (unknown/absent/malformed) fallback. */
export function packPanelIcon(descriptor: string | null | undefined): Component {
  const name = descriptor?.trim();
  return (name && PANEL_ICON_COMPONENTS[name]) || Puzzle;
}
