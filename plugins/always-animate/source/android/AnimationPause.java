/* SPDX-License-Identifier: GPL-3.0-or-later */
package dev.fluttershy.alwaysanimate;

import android.graphics.drawable.Animatable;
import android.graphics.drawable.Drawable;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.View;
import de.robv.android.xposed.XC_MethodHook;
import de.robv.android.xposed.XposedBridge;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.WeakHashMap;

/**
 * Pauses every animated picture for a moment (MarkLong0467): after a chat, server, channel or the DM list is opened (the
 * JavaScript half asks for it, with a length) and, when turned on, while something scrolls.
 *
 * Animated pictures on Android (Fresco's animated drawable for GIF/WebP/APNG avatars, emoji and stickers, and Android's own
 * AnimationDrawable used for avatar decorations) are Drawables that implement Animatable and ask for their next frame with
 * Drawable.scheduleSelf. Those are framework names, so they are the same in every Discord build. While paused:
 * - every animated picture seen so far that is playing is stopped (Animatable.stop),
 * - one that starts or asks for its next frame is stopped too and gets no next frame,
 * and afterwards the ones stopped here are started again. Fresco's drawable shows its first frame while it is stopped.
 *
 * Scrolling is seen through View.onScrollChanged, which lists (RecyclerView) and scroll views call for every step.
 * Only the main thread changes the state here.
 */
final class AnimationPause {
  /** How long after the last scroll step the pictures start again. */
  static final long SCROLL_IDLE_MS = 200;
  static volatile boolean scrollOn;

  private static final Object LOCK = new Object();
  private static final WeakHashMap<Drawable, Boolean> known = new WeakHashMap<Drawable, Boolean>();
  private static final WeakHashMap<Drawable, Boolean> stopped = new WeakHashMap<Drawable, Boolean>();
  private static final Set<String> kinds = new LinkedHashSet<String>();
  private static Handler main;
  private static volatile boolean paused;
  private static long navUntil, scrollUntil;
  private static boolean checkPosted;
  private static int pauses, scrollPauses, stops, restarts, hooked;
  private static String state = "not-started";

  private static final Runnable CHECK = new Runnable() {
    public void run() {
      checkPosted = false;
      long now = SystemClock.uptimeMillis(), until = Math.max(navUntil, scrollUntil);
      if (now < until) { post(until - now); return; }
      leave();
    }
  };

  static boolean paused() { return paused; }

  static void install(List<XC_MethodHook.Unhook> hooks) {
    main = new Handler(Looper.getMainLooper());
    hooked = 0;
    try {
      Method schedule = Drawable.class.getDeclaredMethod("scheduleSelf", Runnable.class, long.class);
      hooks.add(XposedBridge.hookMethod(schedule, new XC_MethodHook() {
        protected void beforeHookedMethod(MethodHookParam param) {
          Object self = param.thisObject;
          if (!(self instanceof Animatable)) return;
          onFrame((Drawable) self, param);
        }
      }));
      hooked++;
    } catch (Throwable error) { state = "frames-unavailable-" + error.getClass().getSimpleName(); }
    try {
      Method scroll = View.class.getDeclaredMethod("onScrollChanged", int.class, int.class, int.class, int.class);
      hooks.add(XposedBridge.hookMethod(scroll, new XC_MethodHook() {
        protected void afterHookedMethod(MethodHookParam param) {
          if (scrollOn) onScroll();
        }
      }));
      hooked++;
    } catch (Throwable error) { state = "scroll-unavailable-" + error.getClass().getSimpleName(); }
    if (hooked == 2) state = "ready";
  }

  /** A picture asks for its next frame. */
  private static void onFrame(final Drawable drawable, XC_MethodHook.MethodHookParam param) {
    synchronized (LOCK) {
      if (!paused) {
        if (known.put(drawable, Boolean.TRUE) == null && kinds.size() < 8) kinds.add(drawable.getClass().getName());
        return;
      }
      param.setResult(null);
      stopped.put(drawable, Boolean.TRUE);
    }
    // Not stopped from inside its own draw: on the next turn of the main thread. One that Discord started again while
    // paused is stopped again here (stop does nothing to one that is already stopped).
    main.post(new Runnable() { public void run() { if (paused) stop(drawable); } });
  }

  private static void onScroll() {
    if (Looper.myLooper() != Looper.getMainLooper()) return;
    scrollUntil = SystemClock.uptimeMillis() + SCROLL_IDLE_MS;
    if (!paused) { scrollPauses++; enter(); }
  }

  /** Pauses for this many milliseconds from now (a longer pause already running is kept). */
  static void pauseFor(final long ms) {
    if (main == null || ms <= 0) return;
    main.post(new Runnable() {
      public void run() {
        long until = SystemClock.uptimeMillis() + Math.min(ms, 10000);
        if (until > navUntil) navUntil = until;
        pauses++;
        enter();
      }
    });
  }

  private static void enter() {
    List<Drawable> playing = new ArrayList<Drawable>();
    synchronized (LOCK) {
      if (!paused) {
        paused = true;
        for (Drawable drawable : new ArrayList<Drawable>(known.keySet())) {
          if (drawable != null && running(drawable)) { stopped.put(drawable, Boolean.TRUE); playing.add(drawable); }
        }
      }
    }
    for (Drawable drawable : playing) stop(drawable);
    if (!checkPosted) post(Math.max(1, Math.max(navUntil, scrollUntil) - SystemClock.uptimeMillis()));
  }

  private static void post(long delay) {
    checkPosted = true;
    main.postDelayed(CHECK, delay);
  }

  private static void leave() {
    List<Drawable> again;
    synchronized (LOCK) {
      paused = false;
      again = new ArrayList<Drawable>(stopped.keySet());
      stopped.clear();
    }
    for (Drawable drawable : again) {
      // One that left the screen while paused stays stopped: its view starts it again when it is shown.
      if (drawable == null || drawable.getCallback() == null || !drawable.isVisible()) continue;
      try { ((Animatable) drawable).start(); restarts++; } catch (Throwable ignored) {}
    }
  }

  private static void stop(Drawable drawable) {
    try { if (running(drawable)) { ((Animatable) drawable).stop(); stops++; } } catch (Throwable ignored) {}
  }

  private static boolean running(Drawable drawable) {
    try { return ((Animatable) drawable).isRunning(); } catch (Throwable ignored) { return false; }
  }

  /** Starts what was stopped here and forgets everything (the plugin is stopped). */
  static void dispose() {
    if (main == null) return;
    main.removeCallbacks(CHECK);
    checkPosted = false;
    navUntil = scrollUntil = 0;
    if (Looper.myLooper() == Looper.getMainLooper()) leave();
    else main.post(new Runnable() { public void run() { leave(); } });
    synchronized (LOCK) { known.clear(); }
    state = "stopped";
  }

  static String status() {
    int seen;
    synchronized (LOCK) { seen = known.size(); }
    StringBuilder out = new StringBuilder();
    out.append("\"pauseState\":\"").append(state).append("\",\"pauseHooks\":").append(hooked)
      .append(",\"pauseScroll\":").append(scrollOn).append(",\"pausing\":").append(paused)
      .append(",\"pauses\":").append(pauses).append(",\"scrollPauses\":").append(scrollPauses)
      .append(",\"pauseStops\":").append(stops).append(",\"pauseRestarts\":").append(restarts)
      .append(",\"animatedSeen\":").append(seen).append(",\"animatedKinds\":\"");
    synchronized (LOCK) {
      boolean first = true;
      for (String kind : kinds) { if (!first) out.append(' '); out.append(kind.replace("\"", "")); first = false; }
    }
    return out.append('"').toString();
  }
}
