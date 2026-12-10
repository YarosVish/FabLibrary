# Changelog

[Русский](CHANGELOG.md)

## 1.1.0 — 10 December 2026

### Google Drive sync

The catalog can live on two computers. The Drive button is in the header.

- A folder that Google Drive for desktop already syncs. No Google Cloud project. Missing previews are copied both ways.
- Or a Google Drive API sign-in (desktop OAuth). The app creates a `Fab Library` folder in Drive and can see only its own files. How to create the OAuth client is in the [README](README.en.md). The Client ID and tokens stay in `%APPDATA%\Fab Library\` and are not committed.
- On startup, data is pulled. After "⟳ Update", it is pushed back. Favorites, notes and collections are sent shortly after you edit them. There is a Sync now button, and disconnecting does not delete files.
- The catalog (library, purchases, wishlist, Quixel) comes from whichever side has the newer update time.
- Favorites, notes and collections are merged by id. If both sides changed the same record, the later edit wins. A deleted collection does not come back from the old computer.
- Old `user.json` and `custom-filters.json` files still load. If the other side has nothing to add, the local file is left untouched. A `.bak` copy is kept before a file is replaced.

### Unreal Engine version filter

Above the library filters: Engine version, with any, only this one, or this one and newer. Versions are collected from each pack's `ue` field and sorted numerically, so 5.10 is newer than 5.9. A new engine shows up in the list after the next data update, with no code change.

Plugins, systems and templates that don't list the chosen version are hidden. Other packs stay, because Fab does not attach engine versions to them. The "UE support" chips follow the newest version in the library instead of a hardcoded number.

During a library update, versions are read from the Fab list. If the list does not include them, plugin listing pages are fetched as well, so a version that just shipped is not missed. Versions already saved are not wiped by an empty reply.

### Desktop shortcut

On the first Windows launch the app asks whether to create a desktop shortcut. The question uses the interface language, and the answer is remembered. The shortcut starts `Запуск.bat` (or the exe itself, if the app was built as a single file). The ☰ menu can create or remove it later.

### Compatibility

The app version is 1.1.0. Profile files from 1.0.0 open without a migration and without losing collections, favorites or notes.
