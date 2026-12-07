declare module 'virtual:wasm-integrity' {
  /** SRI hashes of the WebAssembly files, by file name. */
  const hashes: Record<string, string>;
  export default hashes;
}
