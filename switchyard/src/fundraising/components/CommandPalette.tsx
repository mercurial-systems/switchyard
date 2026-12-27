import { CommandPalette as Palette, type CommandPaletteProps } from "@fund/components/motion/command-palette";
export type { CommandItem } from "@fund/components/motion/command-palette";
export function CommandPalette(props: CommandPaletteProps) {
    return <Palette shortcut="" placeholder="Jump to a page or command…" {...props} />;
}
