/** Metro resolves an imported image file to an asset reference that `<Image source>` accepts. */
declare module '*.png' {
  const asset: number;
  export default asset;
}
