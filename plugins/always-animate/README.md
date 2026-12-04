# Always Animate

Keeps animated pictures playing in Discord for Valenced: profile pictures, banners, server icons, avatar decorations (ears),
emoji, stickers, GIFs and nameplates, including in the native chat.

## Where it comes from

Version 4.0.x merges two projects, both GPL-3.0-or-later:

- **fluttershy_simper67, Always Animate for Valenced 1.0.0-beta16** is the implementation: the picture, emoji, sticker and
  cosmetic animation in `index.js`, the chat bridge, and the native frame player (`android/always-animate.jar`, source in
  `source/android/`) that plays avatar decorations.
- **MarkLong0467** added the GIF and "Reduce motion" switches, "Refresh pictures", the settings screen rows for them, and
  the plugin's identity. Earlier versions (1.x to 3.x) of this plugin were a separate implementation and are in the git history.

Where the two overlapped, the beta16 code is used.

## Files

- `index.js` is the plugin, `manifest.json` its manifest, `android/always-animate.jar` the compiled native part.
- `source/android/` is the Java source of the jar (`AnimationPause.java` is the pause, by MarkLong0467) plus the stubs and `build.sh` to rebuild it (needs a JDK and Android's `dx.jar`).
- `source/THEIR-README.md` is the original beta16 README (change log and test notes).
- Tests: `node tests/always-animate/smoke.cjs`, `node tests/always-animate/apng-gate.cjs` (from beta16) and
  `node tests/always-animate/extras.cjs` (the additions).

## Settings

**Animations**, one switch each: Avatars, Avatar decorations, Server icons, Banners, Emoji, Stickers, Nameplates, Gradient roles,
GIFs and Ignore "Reduce motion". Before 4.2.0, avatars, decorations, server icons and banners shared one switch ("Avatars & frames",
saved as `images`) and nameplates and gradient roles another ("Nameplates & roles", `cosmetics`). If one of those was off, the switches
that replaced it start off too. Settings saved by 3.x (`pictures`, `emoji`, ...) are not read any more.

**Performance** (4.2.0, both off by default):

- **Pause when switching**: Off, or 0.5, 1, 1.5, 2, 2.5, 3, 4 or 5 seconds. For that long after you open or close a chat, switch
  server, channel or DM, or open the DM list, every animated picture stops, so the new screen is drawn without decoding GIFs at the
  same time. The JavaScript part sees the switch (Discord's `CHANNEL_SELECT` action and the root navigator's `state` event, counted
  only when the screen shown changes) and asks the Android part to pause.
- **Pause while scrolling**: animated pictures stop while any list or chat scrolls and start again 0.2 s after it stops.

The pausing is done in `source/android/AnimationPause.java`. Animated pictures on Android (Fresco's animated drawable for GIF/WebP
avatars, emoji and stickers, and the AnimationDrawable that plays decorations) implement `Animatable` and ask for their next frame
with `Drawable.scheduleSelf`; scrolling lists call `View.onScrollChanged`. Both are Android framework methods, so their names are the
same in every Discord build. While paused, each animated picture is stopped (Fresco shows its first frame) and gets no next frame;
afterwards the ones stopped there start again. Troubleshooting shows **Pause** (ready, and how many pauses so far) and **Animated
pictures seen**. Without the Android part the two settings do nothing.

## Speed

4.0.1 makes the two hot paths of the beta16 code cheaper without changing what they do: what kind of component a React element is
(worked out once per component type instead of once per element) and the walk over the rows sent to the native chat (field names
classified once, parts that never hold an avatar skipped). In `tests/always-animate/bench.cjs` that is about 3x faster per element
and 4x faster per chat update. All of beta16's own tests pass unchanged.
