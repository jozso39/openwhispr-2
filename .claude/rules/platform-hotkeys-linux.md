---
paths:
  - "src/helpers/hotkeyManager.js"
  - "src/helpers/*KeyManager.js"
  - "src/helpers/*Shortcut.js"
  - "src/helpers/linux*"
  - "resources/linux-*"
  - "resources/windows-*"
  - "scripts/lib/linux-launcher.js"
---

# Hotkeys and platform backends

Each backend is described in [docs/architecture-reference.md](../../docs/architecture-reference.md): §12 Windows Push-to-Talk, §14 GNOME, §15 Hyprland, and the Helper Modules entries for KDE, COSMIC, `linuxKeyManager.js` and `linuxDbusService.js`.

- **Few hotkeys.** The product keeps two fixed ones: dictation (Globe/Fn by default on macOS, `Control+Super` on Windows and Linux, with F8/F9 as the fallback) and meeting recording. The language modes add the only others (`languageProfileSlots.js`): `languageProfileCycle` switches the mode, and each `languageProfile:<id>` records in its mode like `dictation` does. The renderer owns them and main follows (`sync-language-profile-hotkeys`). GNOME, KDE, Hyprland and COSMIC refuse them, since their shortcuts are bound to a fixed set of actions. The voice assistant and translation hotkeys are being removed, so don't add other slots.
- **Linux backends:** GNOME uses gsettings and the Global Shortcuts portal, KDE uses KGlobalAccel, Hyprland uses `hyprctl bind`, and COSMIC uses a RON config. Where no backend fits, the `linux-key-listener` evdev helper is used. All of them call the `com.openwhispr.App` D-Bus service.
- **Hotkey updates** and capture-mode changes are serialized through `runExclusive`.
- **Windows push-to-talk** needs `windows-key-listener.exe`. Without it, Hold is unavailable and the default hotkey becomes F8.
