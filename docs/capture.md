# Capturing from a Simulator or Android device

`screenshots capture` takes screenshots of booted iOS Simulators or connected Android devices and
emulators and imports them straight into the project. It is a shortcut for saving PNGs and running
`screenshots import`: the captures go through the same discovery, plan, and import transaction, so
screens, resource names, warnings, and `--refresh` behave exactly as they do for imported files.

```sh
screenshots capture devices
screenshots capture ios --locale en-US --name home
screenshots capture android --locale en-US --name home --serial emulator-5554
screenshots capture android --locale en-US --name home,search,settings --delay 5 --save-raw screenshots
screenshots capture ios --locale en-US --name home --udid <iphone-udid>,<ipad-udid>
```

## Requirements

| Source | Machine | Tool |
|---|---|---|
| iOS Simulator (iPhone, iPad, Apple TV, Apple Watch, Apple Vision Pro) | macOS only | Xcode, with `xcrun simctl` available. The Command Line Tools alone do not include `simctl`; select the full app with `sudo xcode-select -s /Applications/Xcode.app`. |
| Android device or emulator | macOS, Windows, or Linux | `adb` from [Android SDK Platform-Tools](https://developer.android.com/tools/releases/platform-tools). The CLI looks for `adb` on `PATH`, then in `$ANDROID_HOME/platform-tools` and `$ANDROID_SDK_ROOT/platform-tools`. A physical device needs USB debugging enabled and this computer authorized. |

`capture ios` on Windows or Linux stops with an explanation before it reads the project or runs any
tool. Capture on a Mac instead, or save Simulator screenshots there and bring them in with
`screenshots import <dir>`.

## List devices

```sh
screenshots capture devices
screenshots capture devices --json
```

The listing shows booted simulators with their UDID and runtime, and every device `adb devices -l`
reports, with the `--device` value each one maps to. A device that cannot be captured yet shows its
state (`unauthorized`, `offline`, `no permissions`, ...). If a tool is missing or the platform is
unsupported, that section says why and the command still succeeds, so it doubles as a setup check.

## Capture screens

```sh
screenshots capture ios     --locale <locale> --name <name>[,...] [--udid <udid>[,...]]     [options]
screenshots capture android --locale <locale> --name <name>[,...] [--serial <serial>[,...]] [options]

options: [--device <device>[,...]] [--delay <seconds>] [--save-raw <dir>] [--layout <id-or-name>] [--refresh]
```

Both also take `--project <path>` and `--store-specs <path>` like every other project command.

| Flag | Meaning |
|---|---|
| `--locale` | Required. The locale the screen belongs to, written exactly as the project uses it (`en`, `en-US`, `pt-BR`, ...). A locale the layout does not have yet is accepted with a warning, which catches typos such as `en_US` for `en-US`. |
| `--name` | Required. The capture name, used as the file stem. It is part of the capture's identity, so reuse the same name to refresh the same screen later. A trailing `.png` is dropped. A comma-separated list captures several screens in one run; see [Batches](#batches). |
| `--udid` | iOS only. Which booted simulator to capture; required when more than one is booted. Matching ignores case. A comma-separated list captures several simulators; see [Several devices](#several-devices). |
| `--serial` | Android only. Which adb device to capture, as `adb devices` prints it; required when more than one device is ready. Matching is exact. A comma-separated list captures several devices. |
| `--device` | The output family. iOS: `iphone`, `ipad`, `tvos`, `watchos`, `visionos`. Android: `phone`, `tablet-7`, `tablet-10`, `chromebook`, `tv`, `wear`, `automotive`, `xr`. When omitted it is inferred; see below. With several devices, one value applies to all of them, or give one value per `--udid`/`--serial` entry, in the same order. |
| `--delay` | Seconds to wait before each screen is captured, from 0 to 600 (decimals allowed). Required when `--name` lists more than one screen. |
| `--save-raw` | Also keep every original PNG in this directory, at the path `screenshots import` reads; see [Keeping the originals](#keeping-the-originals). |
| `--layout` | The layout to import into; required when the project has more than one. |
| `--refresh` | Replace the bytes of the screens that already use this capture instead of adding a screen. |

Locale and name must be 1 to 64 letters, digits, dots, hyphens, or underscores, and start and end
with a letter or digit, because each becomes one segment of the import path. Lists are split on
commas, spaces around entries are ignored, and an empty entry (`home,,search`) or a repeated UDID or
serial is refused.

### Batches

`--name home,search,settings --delay 5` captures three screens in one run without any prompts. Before
each screen the command prints, on stderr, which screen to show and on which devices, then waits the
delay; open that screen in the app meanwhile:

```text
[1/3] Show "home" on Pixel 9 (emulator-5554); capturing in 5 s
[2/3] Show "search" on Pixel 9 (emulator-5554); capturing in 5 s
[3/3] Show "settings" on Pixel 9 (emulator-5554); capturing in 5 s
```

`--delay` is required with more than one name, because capturing again without a pause would only
repeat the same screen. Pass `--delay 0` when something else changes the screen. With a single name,
`--delay` is a countdown before the capture. Two names that give the same capture key (`My.Home` and
`my_home`) are refused before anything runs.

The whole batch is imported in one transaction after the last capture, so the layout gets all of its
screens or none of them. If a capture fails part way, nothing is imported and the message says what
happened to the captures already taken; add `--save-raw` to keep them. Stopping the command with
Ctrl+C during a delay also imports nothing.

### Several devices

`--udid A,B` or `--serial X,Y` captures each listed device for every name, in the order given, so
one run can fill several output families at once, for example an iPhone and an iPad simulator, or a
phone and a 10" tablet emulator. Each device maps to its output family exactly as a single capture
does: from `--device`, otherwise by inference. A tablet still needs `--device`, for example
`--serial phone-1,tab-1 --device phone,tablet-10`.

Every device must map to a different family. Two devices of one family (say two iPhone simulators of
different sizes) would produce the same import path and capture key for every name, so the command
refuses them before capturing anything. Capture such devices in separate runs under different
`--name` values.

### Keeping the originals

`--save-raw <dir>` writes every capture to `<dir>/<platform>/<device>/<locale>/<name>.png` as soon
as it is taken, byte for byte, then imports as usual. That is the layout `screenshots import` reads,
so `--save-raw screenshots` fills the project's `screenshots/` capture folder, and
`screenshots import <dir>` can bring the files in again later.

Files are published through the same safe file writer as exports: written to a private temporary
file, synced, then moved into place, never following a link at the destination. An existing file is
never replaced. The command checks every path it will write before touching a device and stops if
one exists; choose another directory or move the old file. The directory may not be the project's
`assets/` folder or anything inside it, nor the project document or its lock file, and it must be a
directory if it exists. Relative paths resolve against the current directory.

### Output family inference

- iOS Simulator: the runtime and model decide. iOS runtimes map to `iphone` or `ipad` by model name
  (an iPod touch counts as `iphone`), and watchOS, tvOS, and visionOS runtimes map to `watchos`,
  `tvos`, and `visionos`. A model the CLI cannot classify needs `--device`.
- Android: the device's `ro.build.characteristics` property decides. `watch` maps to `wear`, `tv` to
  `tv`, `automotive` to `automotive`, and anything else to `phone`. A tablet always needs `--device
  tablet-7` or `--device tablet-10`, because the store screenshot class depends on the screen size the
  device does not report reliably. Pass `--device` whenever the guess is wrong, for example
  `chromebook` or `xr`.

### What gets imported

A capture of family `<platform>/<device>` with locale `<locale>` and name `<name>` is imported exactly
as if `screenshots import` had read `<platform>/<device>/<locale>/<name>.png`:

- Without `--refresh`, it adds one primary screen whose artboard is the capture size, with the PNG as
  a screenshot element. An Android phone capture taller than the Google Play phone size (phones
  capture at 20:9 and taller, Google Play takes at most 2:1) instead gets a screen of that size, with
  the whole PNG in a dark pinhole phone frame, so it exports as is. The capture key is `<platform>-<device>-<locale>-<name>` lowercased with every
  run of other characters turned into `-` (so `--locale en-US --name Home` gives
  `apple-iphone-en-us-home`), and the resource is stored as `assets/imports/<key>-<digest12>.png`.
  Capturing a name whose key the layout already uses is refused with a hint to use `--refresh`;
  names that differ only in case or punctuation share a key.
- With `--refresh`, every raster reference to that capture in the layout is pointed at the new bytes.
  Screens and elements are not added, moved, or resized. If no screen uses the capture, nothing
  changes and the command says so; if the bytes are identical, it reports the capture as unchanged.

The command prints, for each capture, which device it captured, the import path, and the pixel
size, then where the originals were kept (with `--save-raw`) and the import result:

```text
Captured iPhone 16 Pro (8A1F…) as apple/iphone/en-US/home.png (1206×2622)
Imported 1 screenshot
```

A batch refresh reports its captures together, for example `Refreshed 2 captures (3 references);
1 unchanged; 1 not used by any screen in this layout`, and a warning names each unused capture.

Warnings from import are printed too. The most useful one is a capture whose aspect ratio does not
match the family's lead store size: it imports, but export will refuse it. Pick a simulator or
emulator whose screen matches a store size listed in `store-specs.json`, or capture a different
family.

## Errors and what to do

| Message starts with | Fix |
|---|---|
| `iOS Simulator capture needs macOS with Xcode` | Run on a Mac, or capture Android. |
| `xcrun was not found` / `simctl is part of the full Xcode app` | Install Xcode, open it once, and select it with `xcode-select`. |
| `No iOS Simulator is booted` | Start one from Xcode or with `open -a Simulator`. |
| `More than one simulator is booted` | Pass `--udid`; `capture devices` lists them. |
| `adb was not found` | Install Platform-Tools and add them to `PATH`, or set `ANDROID_HOME`. |
| `... has not authorized this computer` | Unlock the device and accept the USB debugging prompt. |
| `... is offline` | Reconnect the device or restart the emulator, then `adb reconnect`. |
| `adb has no permission to open ...` | On Linux, install udev rules for the device. |
| `More than one Android device is connected` | Pass `--serial`. |
| `... is a tablet; pass --device` | Choose `tablet-7` or `tablet-10`; with several devices, give one family per `--serial` entry. |
| `--name lists N screens; pass --delay` | Add `--delay <seconds>`, or `--delay 0`. |
| `... both capture as <platform>/<device>` | Two selected devices share a family; capture them in separate runs. |
| `--save-raw would replace ...` | Choose another `--save-raw` directory or move the existing file. |
| `Nothing was imported; ...` | A capture in a batch failed. Fix the cause and run the batch again; with `--save-raw` the earlier captures are kept. |
| `... did not return a valid PNG screenshot` | The tool printed something other than an image; check the device is unlocked and on screen. |

Apps that set Android's `FLAG_SECURE` capture as a black screen; that is the device's choice, not a
capture error.

## How it runs

- `xcrun simctl list devices --json` lists simulators; `xcrun simctl io <udid> screenshot --type=png
  <file>` saves the screenshot into a fresh private temporary folder, which is removed afterwards.
- `adb devices -l` lists devices, `adb -s <serial> shell getprop ro.build.characteristics` reads the
  family hint, and `adb -s <serial> exec-out screencap -p` streams the PNG, binary-safe on every OS.
- Every tool is started from an argument array without a shell, with a timeout (30 s for listing,
  60 s for a capture) and an output cap (64 MiB for a screenshot).
- The project, layout, store specs, and `--save-raw` directory are checked before any device is
  touched; every device is then resolved to its family, and every raw path checked, before the first
  capture. The project changes only through one import transaction and its project lock.
- Captures are held in memory until the batch is imported; each is at most 64 MiB, and import refuses
  a batch above 512 MiB in total.

Agents can run `capture` like `import`; it reads a screen and needs no credentials. An agent the editor
starts may run in a sandbox that cannot reach the Simulator or adb, in which case the same errors
appear and a person runs the command instead.
