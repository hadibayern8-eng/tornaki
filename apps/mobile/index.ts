import { registerRootComponent } from 'expo';
import type { ComponentType } from 'react';
import App from './App';

let Root: ComponentType = App;
// The page of shared components (src/dev/Specimen.tsx), for development evidence only. Metro removes
// this branch, and with it the page, from every production bundle.
if (__DEV__ && process.env.EXPO_PUBLIC_UI_SPECIMEN === '1') {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  Root = (require('./src/dev/Specimen') as { default: ComponentType }).default;
}

registerRootComponent(Root);
