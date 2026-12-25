/** Metro resolves an imported image file to an asset reference that `<Image source>` accepts. */
declare module '*.png' {
  const asset: number;
  export default asset;
}

/** Metro resolves an imported font file to an asset reference that expo-font loads. */
declare module '*.ttf' {
  const asset: number;
  export default asset;
}
