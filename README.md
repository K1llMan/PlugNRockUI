# Plug'n'Rock UI [WIP]

UI for Plug'n'Rock Guitar Host. Based on [RS_CDLCPlayer](https://github.com/CyanIC64/RS_CDLCPlayer) by [CyanIC64](https://github.com/CyanIC64). Rewritten on React/Typescript.

## Features
* All from original player.
* Redesign. 
* Localizations support.
* Keyboard shortcuts in 'VS Code'-style.
* Note detection and highlightning.
* Automatic pitch shifting from selected tuning.
* Guitar tuner.
* Tauri as desktop app.
* Automatic tone switch for standart tones descriptors.
* Song caching and searching.
* Basic support for Guitar Pro format.
* NAM/VST tone editor.
* Sort by last playing.
* More to go...

## Ideas
* String colors and fretboard customization.
* Multiplayer with rendering arrangements in different windows.
* Applying tones to standart tones set or individual for song.
* Note transpose (Standard <-> Drop, 2 string in low tuning to match Standard intervals).
* Guitars presets for automatic tuning select.
* Song score, history and progress graphs.
* Playlists with editor.
* Interface step-by-step guide.

## Building from Source

### Prerequisites

Make sure you have the following tools and SDKs installed on your system:

* **[Git](https://git-scm.com)**
* **[Node.js](https://nodejs.org)** (`>= 20.x`) & **[Yarn](https://yarnpkg.com)**
* **[Rust & Cargo](https://rust-lang.org)** (latest stable)
* **[.NET 10 SDK](https://microsoft.com)**
* **Tauri System Dependencies:** Follow the official [Tauri Prerequisites Guide](https://tauri.app) for your OS (WebView2 on Windows, Xcode Command Line Tools on macOS, or `webkit2gtk` / `build-essential` on Linux).

Tested on `Node.js 26.13.0`, .`Net 10`, `Rust 1.92`.

### Build Steps

1. **Clone the guitar host repository:**
   ```bash
   git clone https://github.com/K1llMan/PlugNRockGuitarHost.git
   cd PlugNRockGuitarHost
   ```

2. **Build guitar host app:**
    ```bash
    dotnet publish -c Release 
    ```

3. **Clone the ui repository:**
   ```bash
   git clone https://github.com/K1llMan/PlugNRockUI.git
   cd PlugNRockUI
   ```

4. **Copy guitar host sidecar artifact to src-tauri/binaries.**
   > [!IMPORTANT]
   > Tauri requires external sidecar binaries to include the target triple suffix (e.g., `PlugNRockGuitarHost-x86_64-pc-windows-msvc.exe`). Make sure the output binary matches the name defined in `tauri.conf.json`.

5. **Compile sources:**
   ```bash
   yarn tauri build
   ```   

The compiled installer and executable will be located in:
`src-tauri/target/release/bundle/`    

### Development Mode

To run the application locally with hot-reload:

```bash
yarn tauri dev
```

Portable directory mapped to `src-tauri/portable_data`, `vite` proxies web socket connection to `ws://localhost:5000` by default.

## Third-party code
* [**@microsoft/signalr**](https://github.com/dotnet/aspnetcore/tree/main/src/SignalR/clients/ts/signalr) 11.0.0, MIT
* [**@microsoft/signalr-protocol-msgpack**](https://github.com/dotnet/aspnetcore/tree/main/src/SignalR/clients/ts/signalr-protocol-msgpack) 11.0.0, MIT
* [**fast-xml-parser**](https://github.com/NaturalIntelligence/fast-xml-parser) 5.12.1, MIT
* [**fflate**](https://www.npmjs.com/package/fflate) 0.8.3, MIT
* [**guitarpro-parser**](https://github.com/emilienbev/guitarpro-parser) 2.0.0, Apache-2.0
* [**react-joyride**](https://github.com/gilbarbara/react-joyride) 3.2.0, MIT
* [**intlayer**](https://github.com/aymericzip/intlayer) 9.9.0, Apache-2.0
* [**js-yaml**](https://github.com/nodeca/js-yaml) 5.5.0, MIT
* [**ww2ogg-ts**](https://github.com/warths/ww2ogg-ts) 0.2.0, BSD-3-Clause

## AI Disclosure
* Claude - original project.
* Gemini 4 Hydrogen.
* Qwen3.7-Plus, Qwen3.8-Max, Qwen4-Max.
* unsloth\Qwen4-35B-A3B-UD-Q4_K_XL.

## AI Applications
* Strata
* Cline