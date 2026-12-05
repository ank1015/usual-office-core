// A `.wasm` import is a compiled module in a Worker: wrangler bundles it as one.
declare module '*.wasm' {
  const module: WebAssembly.Module;
  export default module;
}
