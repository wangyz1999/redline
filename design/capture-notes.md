# Capture measurements (this machine, headless shell, Playwright 1.65.1)

- Locally only `chromium_headless_shell` runs (full Chrome lacks a system lib); CI (ubuntu) can run either. Use the default headless shell everywhere for parity.
- `Page.startScreencast` delivers frames at the viewport's CSS size only (1440×900 even with deviceScaleFactor 2 and maxWidth 2880), but at a steady 60 fps.
- `Page.captureScreenshot` gives true 2x frames (2880×1800) once the CDP session itself calls `Emulation.setDeviceMetricsOverride({ width, height, deviceScaleFactor: 2, mobile: false })`; without that call a fresh CDP session captures at 1x. Cost ≈ 170 ms per frame (JPEG q92 or PNG, with a mouse move).
- `Animation.enable` + `Animation.setPlaybackRate` works: CSS transitions/animations can be slowed to match a stop-motion capture (e.g. 30 fps output at ~170 ms per frame ⇒ rate ≈ 0.2). JS timers (toast lifetimes, debounces) are not slowed.
- ffmpeg 9 is on PATH locally (`/home/linuxbrew/.linuxbrew/bin/ffmpeg`); CI installs it with apt.
