# Penpot WASM render

This is the canvas-based WebAssembly render engine for Penpot.

## Rust & Emscripten 

This project is a Rust crate that targets [Emscripten](https://emscripten.org/) (`wasm32-unknown-emscripten`).

We use `wasm32-unknown-emscripten` compilation target:
* It compiles Rust code into WASM
* It generates the JavaScript code (“glue”) to load and run the WASM code

![How Rust, Emscripten, and WASM are connected](docs/images/rust_wasm_schema.png)

### Skia

We use Skia, an Open Source 2D graphics library. In particular, the render engine uses Skia via [custom binaries](https://github.com/penpot/skia-binaries/releases/) of the [rust-skia crate](https://github.com/rust-skia/rust-skia).

## How to build

With the [Penpot Development Environment](https://help.penpot.app/technical-guide/developer/devenv/) running, create a new tab in the tmux.

```sh
cd penpot/render-wasm
./build
```

You can also use `./watch` to run the build on every change.

The build script will compile the project and copy the `.js` and `.wasm` files to their correct location within the frontend app.

### Building inside Docker

If your host system does not have the required toolchain (or compiling Skia locally is problematic), you can build the renderer inside the provided Docker image:

```sh
# From the repository root (override Rust version if needed, e.g. nightly for edition 2024)
docker build -t render-wasm-builder \
  --build-arg RUST_VERSION=nightly \
  -f render-wasm/Dockerfile .

# Start an interactive shell with your current repo directory mounted in-place
docker run --rm -it \
  -v "$PWD:$PWD" \
  -w "$PWD" \
  render-wasm-builder \
  bash

# Inside the container shell
cd render-wasm
./build
```

> **Note:** The Dockerfile defaults to installing the Rust `nightly` toolchain to support crates that already target the upcoming 2024 edition. You can pass `--build-arg RUST_VERSION=<toolchain>` to pin a different Rust release if your dependency set allows it.

The resulting artifacts will be written back into your mounted repository (e.g. `frontend/resources/public/js/render_wasm.js` and `.wasm`).

![Architecture overview](docs/images/architecture_schema.png)


Edit your local `frontend/resources/public/js/config.js` to add the following flags:

- `enable-feature-render-wasm` to enable this render engine.
- `enable-render-wasm-dpr` (optional), to enable using the device pixel ratio.

## How to test

We currently have two types of tests:

- Unit tests

```sh
cd penpot/render-wasm
./test
```

- [Visual Regression Test](./docs/visual_regression_tests.md)

## Technical documentation

- [Serialization](./docs/serialization.md)
- [Tile Rendering](./docs/tile_rendering.md)
- [Texts](./docs/texts.md)
