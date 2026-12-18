/*
 * Import this before @openuidev/react-lang. In development react-lang can
 * auto-mount the OpenUI devtools widget (a dynamic import plus a floating
 * panel). The workbench does not want that, so this sets the shared flag the
 * bootstrap checks, and the widget never loads.
 */
const AUTO_MOUNT_FLAG = Symbol.for("openui.devtools.autoMount");
(globalThis as Record<symbol, unknown>)[AUTO_MOUNT_FLAG] = true;

export {};
