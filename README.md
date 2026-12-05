# Usual Office

An office suite that runs entirely in your browser, and keeps working offline. Your files stay
in your browser. Sheets first; Docs and Slides after.

The engine is Rust, compiled to WebAssembly; the app is React.

## Running it

You need Node 26 and a C toolchain (Xcode's command line tools on macOS, `build-essential` on
Debian). Everything else, Rust included, is installed by:

```sh
scripts/setup.sh
pnpm dev
```

## Working on it

[AGENTS.md](AGENTS.md) is the guide, for people and agents alike: where things are, the
commands, the rules, and how to make a pull request. Why things are as they are is in
[docs/decisions](docs/decisions).
