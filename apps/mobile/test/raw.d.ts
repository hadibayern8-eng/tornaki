// Vite's `?raw` imports (file text as a string), used by the structural guard in sign-in-flow.test.ts.
declare module '*?raw' {
  const text: string;
  export default text;
}
