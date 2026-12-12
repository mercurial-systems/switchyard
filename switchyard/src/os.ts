// Which keys and window furniture this computer has. macOS keeps its window buttons top left and uses ⌘;
// Windows and Linux have theirs top right (or in a system title bar) and use Ctrl.
export const MAC = /mac/i.test(navigator.platform || "") || /Mac OS X/.test(navigator.userAgent || "");
/** The shortcut key's prefix: "⌘" + "K", or "Ctrl+" + "K". */
export const MOD = MAC ? "⌘" : "Ctrl+";
/** The "send" chord as it is written on this computer. */
export const MOD_ENTER = MAC ? "⌘↵" : "Ctrl+Enter";
document.documentElement.dataset.os = MAC ? "mac" : "other";
